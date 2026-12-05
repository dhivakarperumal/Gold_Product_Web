using System.Net;
using System.Net.Sockets;
using System.Text;
using Windows.Devices.Enumeration;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Rfcomm;
using Windows.Networking.Sockets;
using Windows.Storage.Streams;
using WinRtStreamSocket = Windows.Networking.Sockets.StreamSocket;

namespace PrinterAgent;

internal sealed record BluetoothPrinterInfo(string DeviceId, string Name, bool IsPaired);

internal static class BluetoothPrinterService
{
    public static async Task<IReadOnlyList<BluetoothPrinterInfo>> DiscoverAsync()
    {
        var devices = await DeviceInformation.FindAllAsync(BluetoothDevice.GetDeviceSelector());
        return devices
            .Select(device => new BluetoothPrinterInfo(
                device.Id,
                string.IsNullOrWhiteSpace(device.Name) ? "Bluetooth thermal printer" : device.Name,
                device.Pairing.IsPaired))
            .ToArray();
    }

    public static async Task<object> PairAsync(string? deviceId)
    {
        if (string.IsNullOrWhiteSpace(deviceId))
        {
            return new { paired = false, message = "A Bluetooth device must be selected." };
        }

        var device = await DeviceInformation.CreateFromIdAsync(deviceId);
        if (device is null)
        {
            return new { paired = false, message = "The Bluetooth device is no longer available." };
        }
        if (device.Pairing.IsPaired)
        {
            return new { paired = true, message = "Bluetooth device is already paired." };
        }

        var pairingResult = await device.Pairing.PairAsync();
        var paired = pairingResult.Status is DevicePairingResultStatus.Paired or DevicePairingResultStatus.AlreadyPaired;
        return new
        {
            paired,
            message = paired
                ? "Bluetooth device paired."
                : $"Bluetooth pairing failed: {pairingResult.Status}."
        };
    }

    public static async Task ConnectAsync(string? deviceId, byte[]? payload = null)
    {
        if (string.IsNullOrWhiteSpace(deviceId))
        {
            throw new InvalidOperationException("Select and pair a Bluetooth serial thermal printer first.");
        }

        using var bluetooth = await BluetoothDevice.FromIdAsync(deviceId);
        if (bluetooth is null)
        {
            throw new InvalidOperationException("The selected Bluetooth device is no longer available.");
        }
        var services = await bluetooth.GetRfcommServicesAsync(BluetoothCacheMode.Uncached);
        if (services.Error != BluetoothError.Success)
        {
            throw new InvalidOperationException($"Could not discover Bluetooth printer services: {services.Error}.");
        }
        using var service = services.Services.FirstOrDefault(
            item => item.ServiceId.Uuid == RfcommServiceId.SerialPort.Uuid);
        if (service is null)
        {
            throw new InvalidOperationException("The selected Bluetooth device does not expose the standard serial-port service.");
        }
        using var socket = new WinRtStreamSocket();
        await socket.ConnectAsync(service.ConnectionHostName, service.ConnectionServiceName);
        if (payload is null) return;

        using var writer = new DataWriter(socket.OutputStream);
        writer.WriteBytes(payload);
        await writer.StoreAsync();
        await writer.FlushAsync();
    }
}

internal static class PrinterOperations
{
    public static async Task<object> TestConnectionAsync(PrinterProfile printer)
    {
        try
        {
            ValidatePrinter(printer);
            switch (printer.ConnectionType)
            {
                case "lan":
                case "wifi":
                    await TestNetworkConnectionAsync(printer);
                    break;
                case "bluetooth":
                    await BluetoothPrinterService.ConnectAsync(printer.BluetoothDeviceId);
                    break;
                case "usb":
                case "windows":
                case "a4":
                    var name = RequireWindowsPrinter(printer);
                    if (!WindowsPrinterInterop.ListPrinters().Any(
                            item => string.Equals(item.Name, name, StringComparison.OrdinalIgnoreCase)))
                    {
                        throw new InvalidOperationException($"Windows printer '{name}' is not installed for this Windows account.");
                    }
                    if (WindowsPrinterInterop.IsPrinterOffline(name))
                    {
                        throw new InvalidOperationException($"Windows reports printer '{name}' as offline.");
                    }
                    break;
                default:
                    throw new InvalidOperationException("The selected printer connection type is not supported.");
            }
            return new { connected = true, message = "Printer connection is available." };
        }
        catch (Exception error)
        {
            return new { connected = false, message = error.Message };
        }
    }

    public static async Task<object> TestPrintAsync(PrinterProfile printer)
    {
        try
        {
            ValidatePrinter(printer);
            var message = BuildTestMessage(printer);
            var payload = BuildEscPosPayload(printer, message);
            var copyCount = Math.Clamp(printer.Copies, 1, 10);

            if (string.Equals(printer.PaperSize, "A4", StringComparison.OrdinalIgnoreCase))
            {
                var name = RequireWindowsPrinter(printer);
                WindowsPrinterInterop.PrintA4Test(name, copyCount);
            }
            else
            {
                switch (printer.ConnectionType)
                {
                    case "lan":
                    case "wifi":
                        for (var copy = 0; copy < copyCount; copy++)
                        {
                            await SendNetworkPrintAsync(printer, payload);
                        }
                        break;
                    case "bluetooth":
                        for (var copy = 0; copy < copyCount; copy++)
                        {
                            await BluetoothPrinterService.ConnectAsync(printer.BluetoothDeviceId, payload);
                        }
                        break;
                    case "usb":
                    case "windows":
                    case "a4":
                        var name = RequireWindowsPrinter(printer);
                        for (var copy = 0; copy < copyCount; copy++)
                        {
                            WindowsPrinterInterop.PrintRaw(name, payload);
                        }
                        break;
                    default:
                        throw new InvalidOperationException("The selected printer connection type is not supported.");
                }
            }
            return new { printed = true, message = "Test print was sent to the configured printer." };
        }
        catch (Exception error)
        {
            return new { printed = false, message = error.Message };
        }
    }

    private static void ValidatePrinter(PrinterProfile printer)
    {
        if (!printer.IsActive) throw new InvalidOperationException("This printer is inactive.");
        if (printer.Copies is < 1 or > 10) throw new InvalidOperationException("Number of copies must be between 1 and 10.");
        if (printer.ConnectionType is "lan" or "wifi")
        {
            if (!IPAddress.TryParse(printer.IpAddress, out _))
            {
                throw new InvalidOperationException("Enter a valid printer IP address.");
            }
            if (printer.Port is < 1 or > 65535)
            {
                throw new InvalidOperationException("Enter a valid printer port.");
            }
        }
    }

    private static string RequireWindowsPrinter(PrinterProfile printer)
    {
        if (string.IsNullOrWhiteSpace(printer.WindowsPrinterName))
        {
            throw new InvalidOperationException("Select an installed Windows printer.");
        }
        return printer.WindowsPrinterName;
    }

    private static async Task TestNetworkConnectionAsync(PrinterProfile printer)
    {
        ValidatePrinter(printer);
        using var client = new TcpClient();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        await client.ConnectAsync(IPAddress.Parse(printer.IpAddress!), printer.Port!.Value, timeout.Token);
    }

    private static async Task SendNetworkPrintAsync(PrinterProfile printer, byte[] payload)
    {
        using var client = new TcpClient();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        await client.ConnectAsync(IPAddress.Parse(printer.IpAddress!), printer.Port!.Value, timeout.Token);
        await using var stream = client.GetStream();
        await stream.WriteAsync(payload, timeout.Token);
        await stream.FlushAsync(timeout.Token);
    }

    private static string BuildTestMessage(PrinterProfile printer)
    {
        var width = Math.Clamp(printer.PrintWidth, 16, 120);
        var separator = new string('-', width);
        return string.Join("\r\n",
            "SRI GOLDS",
            "PRINTER TEST",
            separator,
            $"Printer: {printer.PrinterName}",
            $"Paper: {printer.PaperSize}",
            $"Time: {DateTime.Now:yyyy-MM-dd HH:mm:ss}",
            separator,
            "This is a sample test ticket.",
            "Existing receipt layouts are unchanged.",
            separator,
            "Thank you",
            string.Empty,
            string.Empty);
    }

    private static byte[] BuildEscPosPayload(PrinterProfile printer, string message)
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        Encoding encoding;
        try
        {
            encoding = Encoding.GetEncoding(printer.CharacterEncoding);
        }
        catch (ArgumentException error)
        {
            throw new InvalidOperationException($"Character encoding '{printer.CharacterEncoding}' is not supported.", error);
        }

        using var output = new MemoryStream();
        output.Write([0x1B, 0x40]);
        output.Write([0x1B, 0x61, 0x01]);
        output.Write([0x1B, 0x45, 0x01]);
        output.Write(encoding.GetBytes("SRI GOLDS\r\n"));
        output.Write([0x1B, 0x45, 0x00]);
        output.Write([0x1B, 0x61, 0x00]);
        output.Write(encoding.GetBytes(message["SRI GOLDS\r\n".Length..]));
        return output.ToArray();
    }
}
