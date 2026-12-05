using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PrinterAgent;

internal static class HtmlPrintService
{
    private static readonly SemaphoreSlim PrintLock = new(1, 1);

    public static async Task<string> PrintAsync(HtmlPrintRequest request, Uri baseUri)
    {
        if (string.IsNullOrWhiteSpace(request.Html) || request.Html.Length > 5 * 1024 * 1024)
        {
            throw new InvalidOperationException("Print HTML must contain between 1 byte and 5 MB.");
        }

        var printer = request.Printer
            ?? throw new InvalidOperationException("A printer profile is required for HTML printing.");
        if (!printer.IsActive) throw new InvalidOperationException("This printer is inactive.");
        if (string.IsNullOrWhiteSpace(printer.WindowsPrinterName))
        {
            throw new InvalidOperationException(
                "Select an installed Windows print queue for this printer before printing HTML documents.");
        }
        if (printer.Copies is < 1 or > 10) throw new InvalidOperationException("Number of copies must be between 1 and 10.");
        if (printer.PaperSize is not ("58mm" or "80mm" or "A4"))
        {
            throw new InvalidOperationException("The selected paper size is not supported.");
        }

        var html = PrepareHtml(request.Html, baseUri);
        await PrintLock.WaitAsync();
        try
        {
            var completion = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            var thread = new Thread(() =>
            {
                try
                {
                    using var form = new HtmlPrintForm(html, printer, completion);
                    Application.Run(form);
                }
                catch (Exception error)
                {
                    completion.TrySetException(error);
                }
            })
            {
                IsBackground = true,
                Name = "PrinterAgent WebView2 print"
            };
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            return await completion.Task.WaitAsync(TimeSpan.FromSeconds(60));
        }
        finally
        {
            PrintLock.Release();
        }
    }

    private static string PrepareHtml(string html, Uri baseUri)
    {
        var safeBase = HtmlEncoder.Default.Encode(baseUri.GetLeftPart(UriPartial.Authority) + "/");
        var cleaned = Regex.Replace(html, @"(?is)<script\b[^>]*>.*?</script\s*>|<script\b[^>]*/\s*>", string.Empty);
        cleaned = Regex.Replace(cleaned, @"(?is)<(iframe|object|embed)\b[^>]*>.*?</\1\s*>|<(iframe|object|embed)\b[^>]*/\s*>", string.Empty);
        cleaned = Regex.Replace(cleaned, @"(?is)<base\b[^>]*>|<meta\b[^>]*http-equiv\s*=\s*['""]?content-security-policy['""]?[^>]*>", string.Empty);
        cleaned = Regex.Replace(
            cleaned,
            @"(?i)\s+on[a-z0-9_-]+\s*=\s*(?:""[^""]*""|'[^']*'|[^\s>]+)",
            string.Empty);
        cleaned = Regex.Replace(
            cleaned,
            @"(?i)(href|src|action)\s*=\s*(['""])\s*(javascript:|data:text/html)[^'""]*\2",
            "$1=\"#\"");

        const string securityHeaders = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline' http: https:; font-src data: http: https:; object-src 'none'; frame-src 'none'; form-action 'none'\">";
        var headStart = Regex.Match(cleaned, @"(?i)<head\b[^>]*>");
        if (headStart.Success)
        {
            return cleaned.Insert(headStart.Index + headStart.Length, $"<base href=\"{safeBase}\">{securityHeaders}");
        }

        return $"<!doctype html><html><head><base href=\"{safeBase}\">{securityHeaders}</head><body>{cleaned}</body></html>";
    }

    private sealed class HtmlPrintForm : Form
    {
        private readonly string _html;
        private readonly PrinterProfile _printer;
        private readonly TaskCompletionSource<string> _completion;
        private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
        private readonly System.Windows.Forms.Timer _timeout = new() { Interval = 50000 };

        public HtmlPrintForm(string html, PrinterProfile printer, TaskCompletionSource<string> completion)
        {
            _html = html;
            _printer = printer;
            _completion = completion;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
            Size = new Size(1200, 900);
            Controls.Add(_webView);
            Shown += PrintDocumentAsync;
            _timeout.Tick += (_, _) => Fail(new TimeoutException("Timed out while preparing or printing the document."));
            _timeout.Start();
        }

        private async void PrintDocumentAsync(object? sender, EventArgs eventArgs)
        {
            try
            {
                await _webView.EnsureCoreWebView2Async();
                var core = _webView.CoreWebView2;
                core.Settings.AreDefaultScriptDialogsEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsWebMessageEnabled = false;
                core.NewWindowRequested += (_, args) => args.Handled = true;
                core.NavigationStarting += (_, args) =>
                {
                    if (!string.Equals(args.Uri, "about:blank", StringComparison.OrdinalIgnoreCase))
                    {
                        args.Cancel = true;
                    }
                };

                var navigation = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                core.NavigationCompleted += (_, args) =>
                {
                    if (args.IsSuccess) navigation.TrySetResult(true);
                    else navigation.TrySetException(new InvalidOperationException(
                        $"The document could not be rendered ({args.WebErrorStatus})."));
                };
                _webView.NavigateToString(_html);
                await navigation.Task.WaitAsync(TimeSpan.FromSeconds(20));
                await WaitForImagesAsync(core);

                var settings = core.Environment.CreatePrintSettings();
                settings.PrinterName = _printer.WindowsPrinterName;
                settings.Copies = _printer.Copies;
                settings.ShouldPrintBackgrounds = true;
                settings.ShouldPrintHeaderAndFooter = false;
                settings.MediaSize = CoreWebView2PrintMediaSize.Custom;
                settings.PageWidth = _printer.PaperSize switch
                {
                    "58mm" => 58 / 25.4,
                    "80mm" => 80 / 25.4,
                    _ => 210 / 25.4
                };
                settings.PageHeight = _printer.PaperSize == "A4" ? 297 / 25.4 : 11.7;

                var result = await core.PrintAsync(settings);
                if (result != CoreWebView2PrintStatus.Succeeded)
                {
                    throw new InvalidOperationException($"Windows WebView2 printing failed: {result}.");
                }
                _completion.TrySetResult($"Document sent to {_printer.PrinterName}.");
                Close();
            }
            catch (Exception error)
            {
                Fail(error);
            }
        }

        private static async Task WaitForImagesAsync(CoreWebView2 core)
        {
            var deadline = DateTime.UtcNow.AddSeconds(20);
            while (DateTime.UtcNow < deadline)
            {
                var result = await core.ExecuteScriptAsync(
                    "Array.from(document.images).map(image => image.complete ? (image.naturalWidth > 0 ? 'ok' : 'error') : 'wait').join(',')");
                var state = JsonSerializer.Deserialize<string>(result) ?? string.Empty;
                if (!state.Contains("wait", StringComparison.Ordinal))
                {
                    if (state.Contains("error", StringComparison.Ordinal))
                    {
                        throw new InvalidOperationException("A document image could not be loaded for printing.");
                    }
                    return;
                }
                await Task.Delay(100);
            }
            throw new TimeoutException("Timed out while loading document images.");
        }

        private void Fail(Exception error)
        {
            _timeout.Stop();
            _completion.TrySetException(error);
            if (!IsDisposed) Close();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            _timeout.Stop();
            _timeout.Dispose();
            _webView.Dispose();
            base.OnFormClosed(e);
        }
    }
}
