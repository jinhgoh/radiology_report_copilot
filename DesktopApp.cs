using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using Microsoft.VisualBasic.ApplicationServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("Radiology Report Copilot")]
[assembly: System.Reflection.AssemblyProduct("Radiology Report Copilot")]
[assembly: System.Reflection.AssemblyCopyright("Copyright \u00a9 2026 Jinhyong Goh. All rights reserved.")]

namespace RadiologyReportCopilot
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            new SingleInstanceApplication().Run(args);
        }
    }

    internal sealed class SingleInstanceApplication : WindowsFormsApplicationBase
    {
        internal SingleInstanceApplication()
        {
            IsSingleInstance = true;
            EnableVisualStyles = true;
            ShutdownStyle = ShutdownMode.AfterMainFormCloses;
        }

        protected override void OnCreateMainForm()
        {
            MainForm = new ReportWindow();
        }

        protected override void OnStartupNextInstance(StartupNextInstanceEventArgs args)
        {
            // The framework delivers this on the original window's UI thread.
            ((ReportWindow)MainForm).RestoreForActivation();
            args.BringToForeground = true;
            base.OnStartupNextInstance(args);
        }
    }

    internal sealed class ReportWindow : Form
    {
        private const string AppUrl = "https://radiology-report-copilot.example/index.html";
        private readonly WebView2 browser = new WebView2();
        private ChartWindow chartWindow;
        private readonly string windowSettingsPath;
        private readonly bool hasSavedWindowSize;
        private FormWindowState lastVisibleState = FormWindowState.Normal;

        public ReportWindow() : this(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".window-size")) { }

        internal ReportWindow(string settingsPath)
        {
            windowSettingsPath = settingsPath;
            Text = "Radiology Report Copilot";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(1400, 900);
            MinimumSize = new Size(720, 600);
            StartPosition = FormStartPosition.CenterScreen;
            WindowState = FormWindowState.Normal;
            hasSavedWindowSize = RestoreWindowSize();
            Resize += delegate
            {
                if (WindowState != FormWindowState.Minimized) lastVisibleState = WindowState;
            };
            browser.Dock = DockStyle.Fill;
            Controls.Add(browser);
            Shown += InitializeBrowser;
        }

        private bool RestoreWindowSize()
        {
            try
            {
                string[] settings = File.ReadAllLines(windowSettingsPath);
                int width, height;
                bool maximized;
                if (settings.Length != 3 || !int.TryParse(settings[0], out width) ||
                    !int.TryParse(settings[1], out height) || !bool.TryParse(settings[2], out maximized) ||
                    width <= 0 || height <= 0) return false;
                Rectangle available = Screen.FromControl(this).WorkingArea;
                MinimumSize = new Size(Math.Min(720, available.Width), Math.Min(600, available.Height));
                Size = new Size(Math.Min(Math.Max(width, MinimumSize.Width), available.Width),
                    Math.Min(Math.Max(height, MinimumSize.Height), available.Height));
                lastVisibleState = maximized ? FormWindowState.Maximized : FormWindowState.Normal;
                WindowState = lastVisibleState;
                return true;
            }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        internal void RestoreForActivation()
        {
            if (WindowState == FormWindowState.Minimized) WindowState = lastVisibleState;
        }

        private void SaveWindowSize()
        {
            Size normalSize = WindowState == FormWindowState.Normal ? Size : RestoreBounds.Size;
            if (normalSize.Width <= 0 || normalSize.Height <= 0) return;
            try
            {
                File.WriteAllLines(windowSettingsPath, new string[] {
                    normalSize.Width.ToString(), normalSize.Height.ToString(),
                    (lastVisibleState == FormWindowState.Maximized).ToString()
                });
            }
            catch (IOException) { /* A settings write failure must not prevent closing. */ }
            catch (UnauthorizedAccessException) { /* Read-only folders keep the default launch behavior. */ }
        }

        protected override void OnFormClosing(FormClosingEventArgs args)
        {
            base.OnFormClosing(args);
            if (!args.Cancel) SaveWindowSize();
        }

        private async void InitializeBrowser(object sender, EventArgs args)
        {
            try
            {
                string root = AppDomain.CurrentDomain.BaseDirectory;
                if (!File.Exists(Path.Combine(root, "index.html")))
                    throw new FileNotFoundException("Keep index.html and the app files beside RadiologyReportCopilot.exe.");

                // This portable app has a separate browser profile; report drafts stay in memory.
                var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, ".webview2"));
                if (IsDisposed) return;
                await browser.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                browser.CoreWebView2.Settings.IsGeneralAutofillEnabled = false;
                browser.CoreWebView2.Settings.IsPasswordAutosaveEnabled = false;
                browser.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "radiology-report-copilot.example", root, CoreWebView2HostResourceAccessKind.Deny);
                browser.CoreWebView2.DownloadStarting += SaveReport;
                browser.CoreWebView2.WebMessageReceived += ReceiveDesktopCommand;
                browser.CoreWebView2.NavigationCompleted += FitWindowToContent;
                browser.CoreWebView2.Navigate(AppUrl);
            }
            catch (Exception error)
            {
                if (IsDisposed) return;
                MessageBox.Show(this,
                    "Could not open the app. Check that Microsoft Edge WebView2 Runtime is installed and that the app folder is writable.\n\n" + error.Message,
                    Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        private async void FitWindowToContent(object sender, CoreWebView2NavigationCompletedEventArgs args)
        {
            if (!args.IsSuccess || browser.Source.AbsoluteUri != AppUrl) return;
            browser.CoreWebView2.NavigationCompleted -= FitWindowToContent;
            try
            {
                // Measure natural panel height instead of letting the viewport size the report.
                string result = await browser.CoreWebView2.ExecuteScriptAsync(@"(() => {
                    document.documentElement.classList.add('desktop-window');
                    return Math.ceil(document.body.getBoundingClientRect().height *
                        window.devicePixelRatio);
                })()");
                int contentHeight;
                if (IsDisposed || hasSavedWindowSize || !int.TryParse(result, out contentHeight)) return;
                Rectangle available = Screen.FromControl(this).WorkingArea;
                int frameHeight = Height - ClientSize.Height;
                MinimumSize = new Size(Math.Min(720, available.Width), Math.Min(600, available.Height));
                Size = new Size(Math.Min(Width, available.Width),
                    Math.Min(Math.Max(MinimumSize.Height, contentHeight + frameHeight), available.Height));
                Location = new Point(available.Left + (available.Width - Width) / 2,
                    available.Top + (available.Height - Height) / 2);
            }
            catch (Exception)
            {
                // Keep the initial usable window size if navigation closes during measurement.
            }
        }

        internal string HandleDesktopCommand(string source, string command)
        {
            if (source != AppUrl) return null;
            switch (command)
            {
                case "always-on-top:on": TopMost = true; break;
                case "always-on-top:off": TopMost = false; break;
                case "desktop-ready": break;
                default: return null;
            }
            return TopMost ? "always-on-top:on" : "always-on-top:off";
        }

        private void ReceiveDesktopCommand(object sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            if (args.Source != AppUrl) return;
            string command;
            try { command = args.TryGetWebMessageAsString(); }
            catch (ArgumentException) { return; }
            if (command == "desktop-ready")
                browser.CoreWebView2.PostWebMessageAsString("charts:ready");
            if (command.StartsWith("chart:", StringComparison.Ordinal))
            {
                BeginInvoke(new Action(delegate { ShowChart(command.Substring(6)); }));
                return;
            }
            string response = HandleDesktopCommand(args.Source, command);
            if (response != null) browser.CoreWebView2.PostWebMessageAsString(response);
        }

        private void ShowChart(string key)
        {
            if (IsDisposed) return;
            if (chartWindow == null || chartWindow.IsDisposed)
                chartWindow = new ChartWindow(this);
            if (!chartWindow.SetChart(key))
            {
                chartWindow.Close();
                browser.CoreWebView2.PostWebMessageAsString("chart-unavailable:" + key);
                return;
            }
            if (!chartWindow.Visible) chartWindow.Show(this);
            chartWindow.Activate();
        }

        private void SaveReport(object sender, CoreWebView2DownloadStartingEventArgs args)
        {
            // Defer the native dialog until the WebView2 callback has returned.
            var deferral = args.GetDeferral();
            args.Handled = true;
            BeginInvoke(new Action(delegate
            {
                try
                {
                    using (var dialog = new SaveFileDialog())
                    {
                        dialog.Title = "Save report";
                        dialog.Filter = "Text report (*.txt)|*.txt";
                        dialog.DefaultExt = "txt";
                        dialog.FileName = Path.GetFileName(args.ResultFilePath);
                        if (dialog.ShowDialog(this) == DialogResult.OK)
                            args.ResultFilePath = dialog.FileName;
                        else
                            args.Cancel = true;
                    }
                }
                finally { deferral.Complete(); }
            }));
        }
    }

    // An owned modeless window stays above the editor without blocking report entry.
    internal sealed class ChartWindow : Form
    {
        private readonly Panel viewport = new Panel { Dock = DockStyle.Fill, AutoScroll = true };
        private readonly PictureBox picture = new PictureBox { SizeMode = PictureBoxSizeMode.Zoom };
        private readonly ToolStrip tabs = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden, AccessibleName = "Reference charts" };
        private readonly ToolStripButton mmvd = new ToolStripButton("MMVD");
        private readonly ToolStripButton ph = new ToolStripButton("PH");
        private readonly ToolStripButton hcm = new ToolStripButton("HCM");
        private readonly ToolStripButton diastolic = new ToolStripButton("Diastolic dysfunction");
        private readonly ToolStripButton stages = new ToolStripButton("Stages");
        private readonly ToolStripButton thickness = new ToolStripButton("Wall thickness");
        private readonly ToolStripButton zoom = new ToolStripButton("Zoom in");

        internal ChartWindow(Form editor)
        {
            ShowInTaskbar = false;
            MinimizeBox = false;
            Icon = editor.Icon;
            BackColor = Color.White;
            StartPosition = FormStartPosition.Manual;
            Rectangle area = Screen.FromControl(editor).WorkingArea;
            MinimumSize = new Size(280, 220);
            // Align with the 40% measurement column, leaving the report on the right.
            int reportLeft = editor.Left + editor.Width * 2 / 5;
            Width = Math.Min(1050, Math.Max(MinimumSize.Width, reportLeft - area.Left - 16));
            Height = Math.Min(area.Height, Width * 2 / 3 + 80);
            Location = new Point(Math.Max(area.Left, reportLeft - Width - 8), area.Top + (area.Height - Height) / 2);

            tabs.Items.AddRange(new ToolStripItem[] { mmvd, ph, hcm, diastolic });
            mmvd.Click += delegate { if (!mmvd.Checked) SetChart("dog:mmvd"); };
            ph.Click += delegate { if (!ph.Checked) SetChart("dog:ph"); };
            hcm.Click += delegate { if (!hcm.Checked) SetChart("cat:hcm"); };
            diastolic.Click += delegate {
                if (!diastolic.Checked) SetChart(hcm.Checked ? "cat:diastolic" : "dog:diastolic");
            };

            var toolbar = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden };
            var close = new ToolStripButton("Close") { Alignment = ToolStripItemAlignment.Right };
            toolbar.Items.AddRange(new ToolStripItem[] { stages, thickness, zoom, close });
            stages.Click += delegate { SetChart("cat:hcm"); };
            thickness.Click += delegate { SetChart("cat:hcm:thickness"); };
            zoom.Click += delegate { SetZoom(!zoom.Checked); };
            close.Click += delegate { Close(); };
            viewport.Controls.Add(picture);
            Controls.Add(viewport);
            Controls.Add(toolbar);
            Controls.Add(tabs);
        }

        internal bool SetChart(string key)
        {
            string file, title;
            switch (key)
            {
                case "dog:mmvd": file = "mmvd-staging.png"; title = "MMVD staging chart"; break;
                case "dog:ph": file = "ph-assessment.png"; title = "PH assessment in dogs"; break;
                case "cat:hcm": file = "hcm-stages.png"; title = "HCM staging in cats"; break;
                case "cat:hcm:thickness": file = "hcm-wall-thickness.png"; title = "HCM staging in cats"; break;
                case "dog:diastolic": file = "diastolic-dog.png"; title = "Diastolic dysfunction in dogs"; break;
                case "cat:diastolic": file = "diastolic-cat.png"; title = "Diastolic dysfunction in cats"; break;
                default: return false;
            }
            string path = Path.Combine(Path.GetDirectoryName(typeof(ChartWindow).Assembly.Location), "assets", file);
            Image next;
            try
            {
                using (var source = Image.FromFile(path)) next = new Bitmap(source);
            }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
            catch (OutOfMemoryException) { return false; } // GDI+ also reports invalid images this way.
            Image previous = picture.Image;
            picture.Image = next;
            if (previous != null) previous.Dispose();
            Text = title;
            bool cat = key.StartsWith("cat:", StringComparison.Ordinal);
            mmvd.Available = ph.Available = !cat;
            hcm.Available = cat;
            mmvd.Checked = key == "dog:mmvd";
            ph.Checked = key == "dog:ph";
            diastolic.Checked = key.EndsWith(":diastolic", StringComparison.Ordinal);
            stages.Checked = key == "cat:hcm";
            thickness.Checked = key == "cat:hcm:thickness";
            hcm.Checked = stages.Checked || thickness.Checked;
            stages.Available = thickness.Available = hcm.Checked;
            SetZoom(false);
            return true;
        }

        private void SetZoom(bool enlarged)
        {
            zoom.Checked = enlarged;
            zoom.Text = enlarged ? "Fit to window" : "Zoom in";
            viewport.AutoScrollPosition = Point.Empty;
            picture.Dock = enlarged ? DockStyle.None : DockStyle.Fill;
            if (!enlarged) return;
            int width = Math.Max(picture.Image.Width, viewport.ClientSize.Width * 3 / 2);
            picture.Bounds = new Rectangle(0, 0, width, width * picture.Image.Height / picture.Image.Width);
        }

        protected override bool ProcessCmdKey(ref Message message, Keys key)
        {
            if (key == Keys.Left || key == Keys.Up || key == Keys.Right || key == Keys.Down)
            {
                var available = tabs.Items.OfType<ToolStripButton>().Where(tab => tab.Available).ToList();
                int current = available.FindIndex(tab => tab.Checked);
                if (current < 0) return false;
                int step = key == Keys.Left || key == Keys.Up ? -1 : 1;
                available[(current + step + available.Count) % available.Count].PerformClick();
                return true;
            }
            if (key != Keys.Escape) return base.ProcessCmdKey(ref message, key);
            Close();
            return true;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && picture.Image != null)
            {
                picture.Image.Dispose();
                picture.Image = null;
            }
            base.Dispose(disposing);
        }
    }
}
