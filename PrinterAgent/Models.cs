using System.Security.Cryptography;

namespace PrinterAgent;

public sealed record PairRequest(string DeviceId);
public sealed record PrinterRequest(PrinterProfile Printer);
public sealed record PrinterTestPrintRequest(PrinterProfile Printer, string JobId);
public sealed record HtmlPrintRequest(string Html, string BaseUrl, PrinterProfile? Printer);

public sealed class PrinterProfile
{
    public string PrinterName { get; set; } = string.Empty;
    public string ConnectionType { get; set; } = string.Empty;
    public string? IpAddress { get; set; }
    public int? Port { get; set; }
    public string? BluetoothDeviceId { get; set; }
    public string? WindowsPrinterName { get; set; }
    public string PaperSize { get; set; } = "80mm";
    public string CharacterEncoding { get; set; } = "CP437";
    public int PrintWidth { get; set; } = 48;
    public int Copies { get; set; } = 1;
    public bool IsActive { get; set; } = true;
}

internal static class AgentToken
{
    public static string LoadOrCreate()
    {
        var directory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "SriGolds",
            "PrinterAgent");
        Directory.CreateDirectory(directory);
        var tokenPath = Path.Combine(directory, "pairing-token");
        if (File.Exists(tokenPath))
        {
            return File.ReadAllText(tokenPath).Trim();
        }

        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        File.WriteAllText(tokenPath, token);
        Console.WriteLine($"Printer agent pairing token (store it in Printer Management): {token}");
        return token;
    }
}
