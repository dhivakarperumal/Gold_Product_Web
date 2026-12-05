# Windows printer agent

The agent runs on the Windows workstation that is physically connected to printers. The web app stores printer profiles and job records on the backend; the agent performs local device discovery and printer I/O.

## Build and run

Install the .NET 8 SDK on the build computer, then publish a self-contained Windows x64 build:

```powershell
dotnet publish .\PrinterAgent.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true
```

For local development, run `npm run dev:printer-agent` from the repository root in a second terminal alongside `npm run dev`. The script starts the agent with the localhost Vite origins allowed; keep that terminal running while discovering or printing.

Set the exact browser origin(s) that are allowed to call the local agent, then launch the published executable:

```powershell
$env:PRINTER_AGENT_ALLOWED_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
.\PrinterAgent.exe
```

For production, replace those origins with the exact HTTPS origin used by the web app. The agent binds only to `127.0.0.1:17891`; do not expose this port on the network.

On first launch the agent creates a random pairing token in `%LOCALAPPDATA%\SriGolds\PrinterAgent\pairing-token` and prints it to the agent console. Copy the token into **Admin → Settings → Printer Management** along with `http://127.0.0.1:17891`. The token is local to the Windows account running the agent. Do not share it. The browser stores these two settings in its local storage.

Install the Microsoft Edge WebView2 Runtime on every workstation that runs the agent. It is used to render the application's existing HTML documents for silent printing to a selected Windows printer queue. The .NET WebView2 package is included in the agent build; the Runtime is a separate Windows prerequisite.

The backend creates the three printer tables on startup. `Backend/migrations/002_create_printer_management.sql` contains the equivalent explicit MySQL schema for deployment pipelines that apply SQL migrations.

## Connection setup

- **LAN / Ethernet and Wi-Fi:** Give the printer a stable IP address, enable its ESC/POS raw-print service (commonly port `9100`), and allow the Windows workstation to reach that address and port. Use the same IP and port in the profile. The agent checks the TCP connection and sends test tickets directly; it does not attempt browser TCP access.
- **Bluetooth:** Enable Bluetooth in Windows. Discover visible devices in the profile form and use **Pair selected device** to invoke Windows pairing. The current agent targets Bluetooth printers that expose the standard RFCOMM Serial Port service and accept ESC/POS data. The agent can list non-printer Bluetooth devices too; the connection test confirms whether a selected device exposes the expected service. BLE-only and vendor-specific Bluetooth protocols are not interchangeable with RFCOMM and are not supported by this generic path.
- **HTML receipts/invoices on LAN, Wi-Fi, or Bluetooth printers:** Install the printer's Windows driver and create a Windows queue for the device. In its printer profile, select that queue under **Windows print queue for HTML documents**. The address/device profile remains responsible for connectivity tests and ESC/POS test tickets; WebView2 uses the selected Windows queue to preserve the existing HTML layout.
- **USB:** Install the vendor's Windows driver and connect the printer before discovery. Select its installed Windows printer queue. Thermal test tickets are sent as raw ESC/POS; the queue/driver must support raw pass-through.
- **Windows printer:** Install and verify the queue in Windows first, then select it from the discovered queue list. The agent checks whether Windows reports it offline.
- **A4:** Select an installed Windows queue and choose A4 paper. The agent sends a native Windows print-document test page using that queue's driver.

## Existing document printing

Billing invoices, take-order receipts, loan agreements, gold-release forms, loan stickers, and dealer statements check the user's active default printer for their print context. If none is configured, the existing browser print dialog and layout are used. If a default printer is configured, the HTML is sent to the loopback agent and rendered by WebView2 to the saved Windows queue; a print failure is reported rather than silently switching printers. HTML print jobs and their results are saved in **Printer Management → Print history**.

The HTML route removes scripts and inline event handlers before rendering. It allows images from data URLs and HTTP(S) sources so embedded loan photos and shop logos remain available. Existing template markup and styles are otherwise retained.

## Safety and troubleshooting

- A browser page cannot enumerate USB devices, pair classic Bluetooth devices, or open arbitrary printer TCP ports. The local agent is required for those operations.
- If an HTML print fails with a WebView2 runtime error, install or repair the Microsoft Edge WebView2 Runtime and restart the agent.
- If the native job reports that no Windows print queue is configured, select the installed queue in the printer profile. LAN/Wi-Fi/Bluetooth profiles need this additional queue for HTML documents even though their connection and ESC/POS test-print paths use the configured device address or Bluetooth service.
- If the page cannot reach the agent, confirm that it is running under the same Windows account, the URL is `http://127.0.0.1:17891`, the token matches the local token file, and the app origin exactly matches `PRINTER_AGENT_ALLOWED_ORIGINS`.
- A successful network connection test only confirms that the printer's TCP port accepts connections; it does not guarantee that its language or paper configuration is correct.
- For Bluetooth, confirm that the printer exposes the RFCOMM Serial Port service and complete any Windows pairing prompt. Many BLE-only mobile printers require a manufacturer-specific SDK.
- For USB thermal printing, reinstall or configure the vendor driver for raw ESC/POS pass-through if the test prints encoded characters or nothing.
- A4 jobs use the installed Windows driver. Select the correct paper size and tray in that driver's preferences.
- Reprinting historical receipts from saved print-history records is not supported; history records job outcomes, not copies of customer document contents.
