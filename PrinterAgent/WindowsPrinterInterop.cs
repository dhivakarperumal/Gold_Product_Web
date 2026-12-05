using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace PrinterAgent;

internal sealed record WindowsPrinterInfo(string Name, bool IsDefault, bool IsOffline);

internal static class WindowsPrinterInterop
{
    private const uint PrinterEnumLocal = 0x00000002;
    private const uint PrinterEnumConnections = 0x00000004;
    private const uint PrinterStatusError = 0x00000002;
    private const uint PrinterStatusOffline = 0x00000080;

    public static IReadOnlyList<WindowsPrinterInfo> ListPrinters()
    {
        EnumPrinters(PrinterEnumLocal | PrinterEnumConnections, null, 4, IntPtr.Zero, 0, out var needed, out _);
        if (needed == 0)
        {
            return Array.Empty<WindowsPrinterInfo>();
        }

        var buffer = Marshal.AllocHGlobal(checked((int)needed));
        try
        {
            if (!EnumPrinters(PrinterEnumLocal | PrinterEnumConnections, null, 4, buffer, needed, out _, out var returned))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not enumerate installed Windows printers.");
            }

            var defaultName = GetDefaultPrinterName();
            var infoSize = Marshal.SizeOf<PrinterInfo4>();
            var printers = new List<WindowsPrinterInfo>(checked((int)returned));
            for (var index = 0; index < returned; index++)
            {
                var info = Marshal.PtrToStructure<PrinterInfo4>(IntPtr.Add(buffer, checked((int)index * infoSize)));
                var name = Marshal.PtrToStringUni(info.PrinterName) ?? string.Empty;
                if (!string.IsNullOrWhiteSpace(name))
                {
                    printers.Add(new WindowsPrinterInfo(
                        name,
                        string.Equals(name, defaultName, StringComparison.OrdinalIgnoreCase),
                        IsPrinterOffline(name)));
                }
            }
            return printers;
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    public static bool IsPrinterOffline(string printerName)
    {
        if (!OpenPrinter(printerName, out var handle, IntPtr.Zero))
        {
            throw new Win32Exception(Marshal.GetLastWin32Error(), $"Could not open printer '{printerName}'.");
        }

        try
        {
            GetPrinter(handle, 2, IntPtr.Zero, 0, out var needed);
            if (needed == 0)
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), $"Could not read the status of printer '{printerName}'.");
            }

            var buffer = Marshal.AllocHGlobal(checked((int)needed));
            try
            {
                if (!GetPrinter(handle, 2, buffer, needed, out _))
                {
                    throw new Win32Exception(Marshal.GetLastWin32Error(), $"Could not read the status of printer '{printerName}'.");
                }
                var info = Marshal.PtrToStructure<PrinterInfo2>(buffer);
                return (info.Status & (PrinterStatusError | PrinterStatusOffline)) != 0;
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }
        finally
        {
            ClosePrinter(handle);
        }
    }

    public static void PrintRaw(string printerName, byte[] payload)
    {
        if (payload.Length == 0) throw new ArgumentException("Print data cannot be empty.", nameof(payload));
        if (!OpenPrinter(printerName, out var handle, IntPtr.Zero))
        {
            throw new Win32Exception(Marshal.GetLastWin32Error(), $"Could not open printer '{printerName}'.");
        }

        var documentStarted = false;
        var pageStarted = false;
        try
        {
            var document = new DocInfo1
            {
                DocumentName = "Sri Golds printer test",
                DataType = "RAW"
            };
            if (StartDocPrinter(handle, 1, ref document) == 0)
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), $"Could not start a print job on '{printerName}'.");
            }
            documentStarted = true;
            if (!StartPagePrinter(handle))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), $"Could not start a print page on '{printerName}'.");
            }
            pageStarted = true;
            if (!WritePrinter(handle, payload, checked((uint)payload.Length), out var written) || written != payload.Length)
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), $"Could not send all print data to '{printerName}'.");
            }
        }
        finally
        {
            if (pageStarted) EndPagePrinter(handle);
            if (documentStarted) EndDocPrinter(handle);
            ClosePrinter(handle);
        }
    }

    public static void PrintA4Test(string printerName, int copies)
    {
        using var document = new System.Drawing.Printing.PrintDocument();
        document.PrinterSettings.PrinterName = printerName;
        document.PrinterSettings.Copies = checked((short)copies);
        if (!document.PrinterSettings.IsValid)
        {
            throw new InvalidOperationException($"Windows printer '{printerName}' is not available.");
        }

        document.DocumentName = "Sri Golds printer test";
        document.PrintPage += (_, eventArgs) =>
        {
            var graphics = eventArgs.Graphics
                ?? throw new InvalidOperationException("The selected printer did not provide a drawing surface.");
            using var heading = new System.Drawing.Font("Arial", 18, System.Drawing.FontStyle.Bold);
            using var body = new System.Drawing.Font("Arial", 12, System.Drawing.FontStyle.Regular);
            graphics.DrawString("SRI GOLDS", heading, System.Drawing.Brushes.Black, 80, 80);
            graphics.DrawString("Printer test page", body, System.Drawing.Brushes.Black, 80, 130);
            graphics.DrawString($"Printed: {DateTime.Now:G}", body, System.Drawing.Brushes.Black, 80, 165);
        };
        document.Print();
    }

    private static string GetDefaultPrinterName()
    {
        var size = 0u;
        GetDefaultPrinter(null, ref size);
        if (size == 0) return string.Empty;
        var buffer = new StringBuilder(checked((int)size));
        return GetDefaultPrinter(buffer, ref size) ? buffer.ToString() : string.Empty;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PrinterInfo4
    {
        public IntPtr PrinterName;
        public IntPtr ServerName;
        public uint Attributes;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PrinterInfo2
    {
        public IntPtr ServerName;
        public IntPtr PrinterName;
        public IntPtr ShareName;
        public IntPtr PortName;
        public IntPtr DriverName;
        public IntPtr Comment;
        public IntPtr Location;
        public IntPtr DevMode;
        public IntPtr SeparatorFile;
        public IntPtr PrintProcessor;
        public IntPtr DataType;
        public IntPtr Parameters;
        public IntPtr SecurityDescriptor;
        public uint Attributes;
        public uint Priority;
        public uint DefaultPriority;
        public uint StartTime;
        public uint UntilTime;
        public uint Status;
        public uint Jobs;
        public uint AveragePagesPerMinute;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DocInfo1
    {
        [MarshalAs(UnmanagedType.LPWStr)]
        public string DocumentName;
        [MarshalAs(UnmanagedType.LPWStr)]
        public string? OutputFile;
        [MarshalAs(UnmanagedType.LPWStr)]
        public string DataType;
    }

    [DllImport("winspool.drv", EntryPoint = "EnumPrintersW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool EnumPrinters(
        uint flags,
        string? name,
        uint level,
        IntPtr printerEnum,
        uint bufferSize,
        out uint needed,
        out uint returned);

    [DllImport("winspool.drv", EntryPoint = "GetDefaultPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool GetDefaultPrinter(StringBuilder? buffer, ref uint bufferSize);

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool OpenPrinter(string printerName, out IntPtr printerHandle, IntPtr defaults);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool ClosePrinter(IntPtr printerHandle);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool GetPrinter(IntPtr printerHandle, uint level, IntPtr printer, uint bufferSize, out uint needed);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint StartDocPrinter(IntPtr printerHandle, uint level, ref DocInfo1 documentInfo);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndDocPrinter(IntPtr printerHandle);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool StartPagePrinter(IntPtr printerHandle);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndPagePrinter(IntPtr printerHandle);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool WritePrinter(IntPtr printerHandle, byte[] buffer, uint bufferSize, out uint bytesWritten);
}
