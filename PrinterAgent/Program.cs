using System.Security.Cryptography;
using System.Text;
using PrinterAgent;

if (!OperatingSystem.IsWindows())
{
    throw new PlatformNotSupportedException("The printer agent is supported on Windows only.");
}

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls("http://127.0.0.1:17891");
var allowedOrigins = (Environment.GetEnvironmentVariable("PRINTER_AGENT_ALLOWED_ORIGINS") ?? string.Empty)
    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
    .ToHashSet(StringComparer.OrdinalIgnoreCase);
if (allowedOrigins.Count == 0)
{
    throw new InvalidOperationException("Set PRINTER_AGENT_ALLOWED_ORIGINS to the exact web-app origin(s) before starting the printer agent.");
}
var token = AgentToken.LoadOrCreate();
var app = builder.Build();

app.Use(async (context, next) =>
{
    var origin = context.Request.Headers.Origin.ToString();
    if (!allowedOrigins.Contains(origin))
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        await context.Response.WriteAsJsonAsync(new { message = "This web-app origin is not allowed by the printer agent." });
        return;
    }

    context.Response.Headers.AccessControlAllowOrigin = origin;
    context.Response.Headers.AccessControlAllowMethods = "GET, POST, OPTIONS";
    context.Response.Headers.AccessControlAllowHeaders = "Authorization, Content-Type";
    context.Response.Headers.Vary = "Origin";
    if (HttpMethods.IsOptions(context.Request.Method))
    {
        context.Response.StatusCode = StatusCodes.Status204NoContent;
        return;
    }

    var suppliedToken = context.Request.Headers.Authorization.ToString();
    if (!suppliedToken.StartsWith("Bearer ", StringComparison.Ordinal))
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        await context.Response.WriteAsJsonAsync(new { message = "A printer-agent pairing token is required." });
        return;
    }
    var candidate = Encoding.UTF8.GetBytes(suppliedToken["Bearer ".Length..]);
    var expected = Encoding.UTF8.GetBytes(token);
    if (candidate.Length != expected.Length || !CryptographicOperations.FixedTimeEquals(candidate, expected))
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        await context.Response.WriteAsJsonAsync(new { message = "The printer-agent pairing token is invalid." });
        return;
    }

    await next();
});

app.MapGet("/api/v1/health", () => Results.Ok(new { status = "ready", platform = "windows" }));
app.MapGet("/api/v1/windows/printers", () => Results.Ok(new { printers = WindowsPrinterInterop.ListPrinters() }));
app.MapGet("/api/v1/bluetooth/discover", async () =>
{
    var devices = await BluetoothPrinterService.DiscoverAsync();
    return Results.Ok(new { devices });
});
app.MapPost("/api/v1/bluetooth/pair", async (PairRequest request) =>
{
    var result = await BluetoothPrinterService.PairAsync(request.DeviceId);
    return Results.Ok(result);
});
app.MapPost("/api/v1/test-connection", async (PrinterRequest request) =>
{
    var result = await PrinterOperations.TestConnectionAsync(request.Printer);
    return Results.Ok(result);
});
app.MapPost("/api/v1/test-print", async (PrinterTestPrintRequest request) =>
{
    var result = await PrinterOperations.TestPrintAsync(request.Printer);
    return Results.Ok(result);
});
app.MapPost("/api/v1/print-html", async (HttpContext context, HtmlPrintRequest? request) =>
{
    if (request is null || request.Printer is null || string.IsNullOrWhiteSpace(request.Html))
    {
        return Results.BadRequest(new { message = "A print document and printer profile are required." });
    }

    var origin = context.Request.Headers.Origin.ToString();
    if (!Uri.TryCreate(request.BaseUrl, UriKind.Absolute, out var baseUri)
        || baseUri.Scheme is not ("http" or "https")
        || !string.IsNullOrEmpty(baseUri.UserInfo)
        || baseUri.AbsolutePath != "/"
        || !string.IsNullOrEmpty(baseUri.Query)
        || !string.IsNullOrEmpty(baseUri.Fragment)
        || !string.Equals(baseUri.GetLeftPart(UriPartial.Authority), origin, StringComparison.OrdinalIgnoreCase))
    {
        return Results.BadRequest(new { message = "The print document base URL must match the allowed web-app origin." });
    }

    try
    {
        var message = await HtmlPrintService.PrintAsync(request, baseUri);
        return Results.Ok(new { printed = true, message });
    }
    catch (InvalidOperationException error)
    {
        return Results.BadRequest(new { message = error.Message });
    }
    catch (Exception error)
    {
        app.Logger.LogError(error, "Native HTML printing failed for {PrinterName}", request.Printer?.PrinterName);
        return Results.Problem(
            detail: error.Message,
            statusCode: StatusCodes.Status502BadGateway,
            title: "Native HTML printing failed");
    }
});

app.Run();
