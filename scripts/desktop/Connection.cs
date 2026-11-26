using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace ConnectionDesktop {
    internal static class NativeMethods {
        [DllImport("user32.dll")]
        internal static extern bool SetProcessDPIAware();
    }

    internal static class Program {
        [STAThread]
        private static void Main() {
            try { NativeMethods.SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    internal sealed class MainForm : Form {
        private static readonly Color Bg = Color.FromArgb(40, 44, 52);
        private static readonly Color PanelBg = Color.FromArgb(33, 37, 43);
        private static readonly Color RaisedBg = Color.FromArgb(48, 53, 63);
        private static readonly Color InputBg = Color.FromArgb(37, 41, 50);
        private static readonly Color LineColor = Color.FromArgb(62, 68, 81);
        private static readonly Color TextColor = Color.FromArgb(199, 205, 215);
        private static readonly Color StrongColor = Color.FromArgb(240, 242, 246);
        private static readonly Color MutedColor = Color.FromArgb(155, 165, 181);
        private static readonly Color AccentColor = Color.FromArgb(235, 195, 105);
        private static readonly Color AccentText = Color.FromArgb(41, 34, 19);
        private static readonly Color SuccessColor = Color.FromArgb(152, 195, 121);
        private static readonly Color DangerColor = Color.FromArgb(240, 138, 145);

        private readonly string _rootDir;
        private readonly string _dataDir;
        private readonly string _version;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();

        private Process _agentProcess;
        private bool _closingApp;
        private Timer _pollTimer;
        private NotifyIcon _tray;

        private Label _statusBadge;
        private Label _accountBadge;
        private TextBox _urlBox;
        private Button _copyUrlBtn;
        private Button _tailscaleBtn;
        private TextBox _usernameBox;
        private TextBox _passwordBox;
        private CheckBox _showPassCheck;
        private Button _saveAccountBtn;
        private Button _startStopBtn;
        private Button _devicesBtn;
        private Button _openFolderBtn;
        private CheckBox _trayCheck;
        private TextBox _logBox;

        public MainForm() {
            _rootDir = ResolveRootDirectory();
            _dataDir = Path.Combine(_rootDir, ".connection-data");
            _version = ReadPackageVersion();

            Text = "Connection " + _version + " - Windows 控制端";
            Size = new Size(760, 680);
            MinimumSize = new Size(660, 580);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Bg;
            ForeColor = TextColor;
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            BuildLayout();
            SetupTray();

            _pollTimer = new Timer();
            _pollTimer.Interval = 2000;
            _pollTimer.Tick += delegate { RefreshState(); };
            _pollTimer.Start();

            Load += delegate {
                EnsureDataDirectorySecurity();
                LoadInitialFields();
                RefreshState();
                AppendLog("Connection " + _version + " 控制面板已就绪。目录：" + _rootDir);
            };
            FormClosing += OnFormClosing;
        }

        private string ResolveRootDirectory() {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            if (File.Exists(Path.Combine(exeDir, "agent", "main.mjs"))) return exeDir;
            DirectoryInfo cur = new DirectoryInfo(exeDir);
            for (int i = 0; i < 4 && cur != null; i++, cur = cur.Parent) {
                if (File.Exists(Path.Combine(cur.FullName, "agent", "main.mjs"))) return cur.FullName;
            }
            return exeDir;
        }

        private string ReadPackageVersion() {
            try {
                string pkg = Path.Combine(_rootDir, "package.json");
                if (File.Exists(pkg)) {
                    var map = _json.Deserialize<Dictionary<string, object>>(File.ReadAllText(pkg, Encoding.UTF8));
                    if (map != null && map.ContainsKey("version") && map["version"] != null) {
                        return "v" + map["version"].ToString();
                    }
                }
            } catch { }
            return "v0.8.0";
        }

        private string FindNodeExe() {
            string[] candidates = new string[] {
                Path.Combine(_rootDir, "runtime", "node.exe"),
                Path.Combine(_rootDir, ".tools", "node", "node.exe")
            };
            foreach (string path in candidates) {
                if (File.Exists(path)) return path;
            }
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';')) {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                string candidate = Path.Combine(dir.Trim(), "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        private string FindTailscaleExe() {
            string programFiles = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tailscale", "tailscale.exe");
            if (File.Exists(programFiles)) return programFiles;
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';')) {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                string candidate = Path.Combine(dir.Trim(), "tailscale.exe");
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        private void EnsureDataDirectorySecurity() {
            try {
                if (!Directory.Exists(_dataDir)) Directory.CreateDirectory(_dataDir);
                DirectorySecurity sec = new DirectorySecurity();
                sec.SetAccessRuleProtection(true, false);
                SecurityIdentifier currentUser = WindowsIdentity.GetCurrent().User;
                SecurityIdentifier systemSid = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
                if (currentUser != null) {
                    sec.AddAccessRule(new FileSystemAccessRule(currentUser, FileSystemRights.FullControl,
                        InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
                }
                sec.AddAccessRule(new FileSystemAccessRule(systemSid, FileSystemRights.FullControl,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
                Directory.SetAccessControl(_dataDir, sec);
            } catch { }
        }

        private Panel MakeCard(string titleText, int top, int height) {
            Panel card = new Panel();
            card.Location = new Point(20, top);
            card.Size = new Size(ClientSize.Width - 40, height);
            card.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            card.BackColor = PanelBg;
            card.Padding = new Padding(14);
            card.Paint += delegate(object s, PaintEventArgs e) {
                using (Pen pen = new Pen(LineColor, 1)) {
                    e.Graphics.DrawRectangle(pen, 0, 0, card.Width - 1, card.Height - 1);
                }
            };

            Label title = new Label();
            title.Text = titleText;
            title.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            title.ForeColor = StrongColor;
            title.AutoSize = true;
            title.Location = new Point(14, 12);
            card.Controls.Add(title);
            return card;
        }

        private Button MakeButton(string text, bool primary) {
            Button btn = new Button();
            btn.Text = text;
            btn.FlatStyle = FlatStyle.Flat;
            btn.FlatAppearance.BorderSize = 1;
            btn.FlatAppearance.BorderColor = primary ? AccentColor : LineColor;
            btn.BackColor = primary ? AccentColor : RaisedBg;
            btn.ForeColor = primary ? AccentText : StrongColor;
            btn.Font = new Font("Microsoft YaHei UI", 9f, primary ? FontStyle.Bold : FontStyle.Regular);
            btn.Cursor = Cursors.Hand;
            btn.Height = 32;
            return btn;
        }

        private TextBox MakeInput(bool password) {
            TextBox tb = new TextBox();
            tb.BackColor = InputBg;
            tb.ForeColor = StrongColor;
            tb.BorderStyle = BorderStyle.FixedSingle;
            tb.Font = new Font("Consolas", 10f);
            if (password) tb.UseSystemPasswordChar = true;
            return tb;
        }

        private void BuildLayout() {
            // Header
            Panel header = new Panel();
            header.Location = new Point(20, 14);
            header.Size = new Size(ClientSize.Width - 40, 44);
            header.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;

            Label brand = new Label();
            brand.Text = ">_  Connection";
            brand.Font = new Font("Microsoft YaHei UI", 14f, FontStyle.Bold);
            brand.ForeColor = AccentColor;
            brand.AutoSize = true;
            brand.Location = new Point(0, 6);
            header.Controls.Add(brand);

            Label sub = new Label();
            sub.Text = "Windows 远程开发控制端 " + _version;
            sub.ForeColor = MutedColor;
            sub.AutoSize = true;
            sub.Location = new Point(165, 13);
            header.Controls.Add(sub);

            _statusBadge = new Label();
            _statusBadge.Text = "● 检测中…";
            _statusBadge.ForeColor = MutedColor;
            _statusBadge.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold);
            _statusBadge.AutoSize = true;
            _statusBadge.Location = new Point(header.Width - 150, 12);
            _statusBadge.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            header.Controls.Add(_statusBadge);
            Controls.Add(header);

            // Card 1: Connection & Service Control
            Panel statusCard = MakeCard("服务状态与手机连接地址", 64, 138);
            Label urlLabel = new Label();
            urlLabel.Text = "手机连接地址（Tailscale HTTPS）：";
            urlLabel.ForeColor = MutedColor;
            urlLabel.AutoSize = true;
            urlLabel.Location = new Point(14, 42);
            statusCard.Controls.Add(urlLabel);

            _urlBox = MakeInput(false);
            _urlBox.ReadOnly = true;
            _urlBox.Location = new Point(14, 64);
            _urlBox.Size = new Size(statusCard.Width - 250, 26);
            _urlBox.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            statusCard.Controls.Add(_urlBox);

            _copyUrlBtn = MakeButton("复制地址", false);
            _copyUrlBtn.Size = new Size(92, 28);
            _copyUrlBtn.Location = new Point(statusCard.Width - 226, 63);
            _copyUrlBtn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            _copyUrlBtn.Click += delegate {
                if (!string.IsNullOrEmpty(_urlBox.Text)) {
                    Clipboard.SetText(_urlBox.Text);
                    AppendLog("已复制连接地址：" + _urlBox.Text);
                }
            };
            statusCard.Controls.Add(_copyUrlBtn);

            _tailscaleBtn = MakeButton("配置 Tailscale", false);
            _tailscaleBtn.Size = new Size(116, 28);
            _tailscaleBtn.Location = new Point(statusCard.Width - 128, 63);
            _tailscaleBtn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            _tailscaleBtn.Click += delegate { ConfigureTailscale(); };
            statusCard.Controls.Add(_tailscaleBtn);

            _startStopBtn = MakeButton("启动服务", true);
            _startStopBtn.Size = new Size(126, 32);
            _startStopBtn.Location = new Point(14, 98);
            _startStopBtn.Click += delegate { ToggleAgent(); };
            statusCard.Controls.Add(_startStopBtn);

            _devicesBtn = MakeButton("管理手机设备", false);
            _devicesBtn.Size = new Size(116, 32);
            _devicesBtn.Location = new Point(150, 98);
            _devicesBtn.Click += delegate { OpenDevicesDialog(); };
            statusCard.Controls.Add(_devicesBtn);

            _openFolderBtn = MakeButton("打开数据目录", false);
            _openFolderBtn.Size = new Size(112, 32);
            _openFolderBtn.Location = new Point(276, 98);
            _openFolderBtn.Click += delegate {
                EnsureDataDirectorySecurity();
                Process.Start("explorer.exe", _dataDir);
            };
            statusCard.Controls.Add(_openFolderBtn);

            _trayCheck = new CheckBox();
            _trayCheck.Text = "关闭窗口时最小化到托盘";
            _trayCheck.Checked = true;
            _trayCheck.ForeColor = MutedColor;
            _trayCheck.AutoSize = true;
            _trayCheck.Location = new Point(404, 105);
            statusCard.Controls.Add(_trayCheck);
            Controls.Add(statusCard);

            // Card 2: Login Credentials (Username + Password)
            Panel authCard = MakeCard("手机登录账号设置", 214, 148);
            _accountBadge = new Label();
            _accountBadge.Text = "未配置";
            _accountBadge.ForeColor = AccentColor;
            _accountBadge.AutoSize = true;
            _accountBadge.Location = new Point(170, 14);
            authCard.Controls.Add(_accountBadge);

            Label userLabel = new Label();
            userLabel.Text = "用户名（可选，留空仅密码）";
            userLabel.ForeColor = MutedColor;
            userLabel.AutoSize = true;
            userLabel.Location = new Point(14, 42);
            authCard.Controls.Add(userLabel);

            _usernameBox = MakeInput(false);
            _usernameBox.Location = new Point(14, 64);
            _usernameBox.Size = new Size(220, 26);
            authCard.Controls.Add(_usernameBox);

            Label passLabel = new Label();
            passLabel.Text = "登录密码（8–128 位）";
            passLabel.ForeColor = MutedColor;
            passLabel.AutoSize = true;
            passLabel.Location = new Point(250, 42);
            authCard.Controls.Add(passLabel);

            _passwordBox = MakeInput(true);
            _passwordBox.Location = new Point(250, 64);
            _passwordBox.Size = new Size(authCard.Width - 390, 26);
            _passwordBox.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
            authCard.Controls.Add(_passwordBox);

            _saveAccountBtn = MakeButton("保存账号密码", true);
            _saveAccountBtn.Size = new Size(118, 30);
            _saveAccountBtn.Location = new Point(authCard.Width - 130, 62);
            _saveAccountBtn.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            _saveAccountBtn.Click += delegate { SaveAccountCredentials(); };
            authCard.Controls.Add(_saveAccountBtn);

            _showPassCheck = new CheckBox();
            _showPassCheck.Text = "显示密码";
            _showPassCheck.ForeColor = MutedColor;
            _showPassCheck.AutoSize = true;
            _showPassCheck.Location = new Point(250, 96);
            _showPassCheck.CheckedChanged += delegate {
                _passwordBox.UseSystemPasswordChar = !_showPassCheck.Checked;
            };
            authCard.Controls.Add(_showPassCheck);

            Label authHint = new Label();
            authHint.Text = "提示：手机冷启动应用时验证此账号密码，连接后切网/断线自动静默重连。修改后需重启服务生效。";
            authHint.ForeColor = MutedColor;
            authHint.AutoSize = true;
            authHint.Location = new Point(14, 120);
            authCard.Controls.Add(authHint);
            Controls.Add(authCard);

            // Card 3: Live Logs
            Panel logCard = MakeCard("运行日志", 374, ClientSize.Height - 394);
            logCard.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            _logBox = new TextBox();
            _logBox.Multiline = true;
            _logBox.ReadOnly = true;
            _logBox.ScrollBars = ScrollBars.Vertical;
            _logBox.BackColor = InputBg;
            _logBox.ForeColor = TextColor;
            _logBox.BorderStyle = BorderStyle.FixedSingle;
            _logBox.Font = new Font("Consolas", 9f);
            _logBox.Location = new Point(14, 38);
            _logBox.Size = new Size(logCard.Width - 28, logCard.Height - 52);
            _logBox.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            logCard.Controls.Add(_logBox);
            Controls.Add(logCard);
        }

        private void SetupTray() {
            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("打开控制面板", null, delegate { RestoreFromTray(); });
            menu.Items.Add("启动 / 停止服务", null, delegate { ToggleAgent(); });
            menu.Items.Add("-");
            menu.Items.Add("退出（并停止本窗口启动的服务）", null, delegate {
                _closingApp = true;
                StopOwnedAgentSync();
                Close();
            });

            _tray = new NotifyIcon();
            _tray.Text = "Connection " + _version;
            _tray.ContextMenuStrip = menu;
            try { _tray.Icon = Icon ?? SystemIcons.Application; } catch { _tray.Icon = SystemIcons.Application; }
            _tray.Visible = true;
            _tray.DoubleClick += delegate { RestoreFromTray(); };
        }

        private void RestoreFromTray() {
            Show();
            WindowState = FormWindowState.Normal;
            Activate();
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e) {
            if (!_closingApp && _trayCheck.Checked && e.CloseReason == CloseReason.UserClosing && IsAgentRunning()) {
                e.Cancel = true;
                Hide();
                _tray.ShowBalloonTip(2000, "Connection 仍在后台运行", "已最小化到系统托盘，手机可继续连接。", ToolTipIcon.Info);
                return;
            }
            StopOwnedAgentSync();
            if (_pollTimer != null) _pollTimer.Stop();
            if (_tray != null) _tray.Visible = false;
        }

        private void AppendLog(string line) {
            if (IsDisposed || string.IsNullOrEmpty(line)) return;
            if (InvokeRequired) {
                BeginInvoke(new Action<string>(AppendLog), line);
                return;
            }
            string stamp = DateTime.Now.ToString("HH:mm:ss");
            _logBox.AppendText("[" + stamp + "] " + line + Environment.NewLine);
            if (_logBox.TextLength > 32000) {
                _logBox.Text = _logBox.Text.Substring(_logBox.TextLength - 16000);
                _logBox.SelectionStart = _logBox.TextLength;
                _logBox.ScrollToCaret();
            }
        }

        private Dictionary<string, object> ReadJsonFile(string path) {
            try {
                if (!File.Exists(path)) return null;
                return _json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
            } catch {
                return null;
            }
        }

        private void LoadInitialFields() {
            var pass = ReadJsonFile(Path.Combine(_dataDir, "password.json"));
            if (pass != null && pass.ContainsKey("username") && pass["username"] != null) {
                _usernameBox.Text = pass["username"].ToString();
            }
        }

        private bool IsAgentRunning() {
            if (_agentProcess != null && !_agentProcess.HasExited) return true;
            var rt = ReadJsonFile(Path.Combine(_dataDir, "runtime.json"));
            if (rt == null || !rt.ContainsKey("pid")) return false;
            try {
                int pid = Convert.ToInt32(rt["pid"]);
                Process p = Process.GetProcessById(pid);
                return !p.HasExited;
            } catch {
                return false;
            }
        }

        private void RefreshState() {
            bool running = IsAgentRunning();
            var rt = ReadJsonFile(Path.Combine(_dataDir, "runtime.json"));
            var cfg = ReadJsonFile(Path.Combine(_dataDir, "config.json"));
            var pass = ReadJsonFile(Path.Combine(_dataDir, "password.json"));

            string publicUrl = null;
            if (running && rt != null && rt.ContainsKey("publicUrl") && rt["publicUrl"] != null) {
                publicUrl = rt["publicUrl"].ToString();
            } else if (cfg != null && cfg.ContainsKey("publicUrl") && cfg["publicUrl"] != null) {
                publicUrl = cfg["publicUrl"].ToString();
            } else if (running && rt != null && rt.ContainsKey("port")) {
                publicUrl = "http://127.0.0.1:" + rt["port"];
            }
            _urlBox.Text = publicUrl ?? "尚未配置 Tailscale HTTPS（可点击右侧“配置 Tailscale”）";
            _copyUrlBtn.Enabled = !string.IsNullOrEmpty(publicUrl);

            if (pass == null) {
                _accountBadge.Text = "未设置（首次启动前请先设置账号密码）";
                _accountBadge.ForeColor = DangerColor;
            } else if (pass.ContainsKey("username") && pass["username"] != null && !string.IsNullOrWhiteSpace(pass["username"].ToString())) {
                _accountBadge.Text = "已设置账号：" + pass["username"];
                _accountBadge.ForeColor = SuccessColor;
            } else {
                _accountBadge.Text = "已设置固定密码（未设置用户名）";
                _accountBadge.ForeColor = SuccessColor;
            }

            if (running) {
                string portText = rt != null && rt.ContainsKey("port") ? rt["port"].ToString() : "4318";
                _statusBadge.Text = "● 运行中 (:" + portText + ")";
                _statusBadge.ForeColor = SuccessColor;
                _startStopBtn.Text = "停止服务";
                _startStopBtn.BackColor = RaisedBg;
                _startStopBtn.ForeColor = DangerColor;
                _startStopBtn.FlatAppearance.BorderColor = DangerColor;
                _devicesBtn.Enabled = true;
            } else {
                _statusBadge.Text = "● 已停止";
                _statusBadge.ForeColor = MutedColor;
                _startStopBtn.Text = "启动服务";
                _startStopBtn.BackColor = AccentColor;
                _startStopBtn.ForeColor = AccentText;
                _startStopBtn.FlatAppearance.BorderColor = AccentColor;
                _devicesBtn.Enabled = false;
            }
        }

        private void SaveAccountCredentials() {
            string node = FindNodeExe();
            if (node == null) {
                MessageBox.Show(this, "未找到 Node.js 运行环境（runtime\\node.exe）。", "缺少运行环境", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            string username = _usernameBox.Text.Trim();
            string password = _passwordBox.Text;
            if (password.Length < 8 || password.Length > 128) {
                MessageBox.Show(this, "登录密码长度需要 8–128 个字符。", "密码格式不正确", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            foreach (char ch in password) {
                if (ch < 32) {
                    MessageBox.Show(this, "密码不能包含控制字符或换行。", "密码格式不正确", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }
            }
            if (username.Length > 60) {
                MessageBox.Show(this, "用户名最多 60 个字符。", "用户名过长", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _saveAccountBtn.Enabled = false;
            try {
                EnsureDataDirectorySecurity();
                string payload = string.IsNullOrEmpty(username)
                    ? password
                    : _json.Serialize(new Dictionary<string, string> { { "username", username }, { "password", password } });

                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = node;
                psi.Arguments = "\"agent/main.mjs\" set-password";
                psi.WorkingDirectory = _rootDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardInput = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                using (Process proc = Process.Start(psi)) {
                    using (StreamWriter sw = new StreamWriter(proc.StandardInput.BaseStream, new UTF8Encoding(false))) {
                        sw.Write(payload);
                    }
                    string stdout = proc.StandardOutput.ReadToEnd();
                    string stderr = proc.StandardError.ReadToEnd();
                    proc.WaitForExit(15000);
                    if (proc.ExitCode != 0) {
                        string err = string.IsNullOrWhiteSpace(stderr) ? stdout : stderr;
                        AppendLog("保存账号密码失败：" + err.Trim());
                        MessageBox.Show(this, err.Trim(), "保存失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        return;
                    }
                    _passwordBox.Text = "";
                    AppendLog(stdout.Trim());
                    RefreshState();
                    if (IsAgentRunning()) {
                        var ans = MessageBox.Show(this, "账号密码已保存。是否立即重启服务使其生效？", "需要重启服务", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                        if (ans == DialogResult.Yes) {
                            StopAgent();
                            Timer t = new Timer();
                            t.Interval = 700;
                            t.Tick += delegate { t.Stop(); t.Dispose(); StartAgent(); };
                            t.Start();
                        }
                    } else {
                        MessageBox.Show(this, "账号密码已保存。现在可以点击“启动服务”。", "保存成功", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            } catch (Exception ex) {
                AppendLog("保存账号密码异常：" + ex.Message);
                MessageBox.Show(this, ex.Message, "保存异常", MessageBoxButtons.OK, MessageBoxIcon.Error);
            } finally {
                _saveAccountBtn.Enabled = true;
            }
        }

        private void ToggleAgent() {
            if (IsAgentRunning()) StopAgent();
            else StartAgent();
        }

        private void StartAgent() {
            if (IsAgentRunning()) return;
            var pass = ReadJsonFile(Path.Combine(_dataDir, "password.json"));
            if (pass == null) {
                var r = MessageBox.Show(this, "尚未设置登录账号和密码，建议先设置后再启动。是否仍以一次性配对码模式启动？", "提示", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (r != DialogResult.Yes) return;
            }
            string node = FindNodeExe();
            if (node == null) {
                MessageBox.Show(this, "未找到 Node.js 运行环境（runtime\\node.exe）。", "无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            EnsureDataDirectorySecurity();
            try {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = node;
                psi.Arguments = "\"agent/main.mjs\" start";
                psi.WorkingDirectory = _rootDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                _agentProcess = new Process();
                _agentProcess.StartInfo = psi;
                _agentProcess.EnableRaisingEvents = true;
                _agentProcess.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) {
                    if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data);
                };
                _agentProcess.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) {
                    if (!string.IsNullOrEmpty(e.Data)) AppendLog("[stderr] " + e.Data);
                };
                _agentProcess.Exited += delegate {
                    AppendLog("Agent 进程已退出。");
                    if (!IsDisposed) BeginInvoke(new Action(RefreshState));
                };
                _agentProcess.Start();
                _agentProcess.BeginOutputReadLine();
                _agentProcess.BeginErrorReadLine();
                AppendLog("正在启动 Connection Agent (PID " + _agentProcess.Id + ")...");
                RefreshState();
            } catch (Exception ex) {
                AppendLog("启动失败：" + ex.Message);
                MessageBox.Show(this, ex.Message, "启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private string AdminPost(string action, string bodyJson) {
            var rt = ReadJsonFile(Path.Combine(_dataDir, "runtime.json"));
            if (rt == null || !rt.ContainsKey("port") || !rt.ContainsKey("adminSecret")) {
                throw new InvalidOperationException("未找到运行中的本地管理配置。");
            }
            string url = "http://127.0.0.1:" + rt["port"] + "/api/admin/" + action;
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "POST";
            req.Timeout = 5000;
            req.ContentType = "application/json; charset=utf-8";
            req.Headers.Add("X-Connection-Admin", rt["adminSecret"].ToString());
            byte[] bytes = Encoding.UTF8.GetBytes(bodyJson ?? "{}");
            using (Stream reqStream = req.GetRequestStream()) {
                reqStream.Write(bytes, 0, bytes.Length);
            }
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) {
                return sr.ReadToEnd();
            }
        }

        private void StopAgent() {
            try {
                AdminPost("stop", "{}");
                AppendLog("已发送停止信号给 Agent。");
            } catch {
                StopOwnedAgentSync();
            }
            RefreshState();
        }

        private void StopOwnedAgentSync() {
            if (_agentProcess != null) {
                try {
                    if (!_agentProcess.HasExited) {
                        try { AdminPost("stop", "{}"); } catch { }
                        if (!_agentProcess.WaitForExit(1500)) _agentProcess.Kill();
                    }
                } catch { }
                try { _agentProcess.Dispose(); } catch { }
                _agentProcess = null;
            }
        }

        private void ConfigureTailscale() {
            string ts = FindTailscaleExe();
            if (ts == null) {
                MessageBox.Show(this, "未检测到 Tailscale。请先安装并登录 Tailscale for Windows（https://tailscale.com/download），然后再点击此按钮。", "未安装 Tailscale", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            _tailscaleBtn.Enabled = false;
            System.Threading.ThreadPool.QueueUserWorkItem(delegate {
                try {
                    AppendLog("正在检查 Tailscale 状态并配置 HTTPS 转发 (tailscale serve)...");
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = "powershell.exe";
                    psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + Path.Combine(_rootDir, "scripts", "Configure-Tailscale.ps1") + "\"";
                    psi.WorkingDirectory = _rootDir;
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.RedirectStandardOutput = true;
                    psi.RedirectStandardError = true;
                    psi.StandardOutputEncoding = Encoding.UTF8;
                    psi.StandardErrorEncoding = Encoding.UTF8;
                    using (Process p = Process.Start(psi)) {
                        string outText = p.StandardOutput.ReadToEnd();
                        string errText = p.StandardError.ReadToEnd();
                        p.WaitForExit(30000);
                        if (!string.IsNullOrWhiteSpace(outText)) AppendLog(outText.Trim());
                        if (!string.IsNullOrWhiteSpace(errText)) AppendLog(errText.Trim());
                        BeginInvoke(new Action(delegate {
                            RefreshState();
                            if (p.ExitCode == 0) {
                                MessageBox.Show(this, "Tailscale HTTPS 配置成功！如果服务已在运行，请重启服务生效。", "配置成功", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            } else {
                                MessageBox.Show(this, "Tailscale 配置未完成，请先打开系统托盘中的 Tailscale 并确认已登录、启用 MagicDNS。", "配置未完成", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            }
                        }));
                    }
                } catch (Exception ex) {
                    AppendLog("配置 Tailscale 出错：" + ex.Message);
                } finally {
                    if (!IsDisposed) BeginInvoke(new Action(delegate { _tailscaleBtn.Enabled = true; }));
                }
            });
        }

        private void OpenDevicesDialog() {
            try {
                string raw = AdminPost("devices", "{}");
                var root = _json.Deserialize<Dictionary<string, object>>(raw);
                var list = root["devices"] as System.Collections.ArrayList;

                Form dlg = new Form();
                dlg.Text = "已授权手机设备";
                dlg.Size = new Size(520, 360);
                dlg.StartPosition = FormStartPosition.CenterParent;
                dlg.BackColor = Bg;
                dlg.ForeColor = TextColor;
                dlg.Font = Font;

                ListBox lb = new ListBox();
                lb.Location = new Point(16, 16);
                lb.Size = new Size(472, 238);
                lb.BackColor = InputBg;
                lb.ForeColor = StrongColor;
                var ids = new List<string>();
                if (list != null) {
                    foreach (object itemObj in list) {
                        var item = itemObj as Dictionary<string, object>;
                        if (item == null) continue;
                        string id = item["id"].ToString();
                        string name = item["name"].ToString();
                        bool revoked = item.ContainsKey("revokedAt") && item["revokedAt"] != null;
                        ids.Add(revoked ? null : id);
                        lb.Items.Add(name + (revoked ? "  [已撤销]" : "  [已授权]") + "  (" + id.Substring(0, 8) + ")");
                    }
                }
                dlg.Controls.Add(lb);

                Button revokeBtn = MakeButton("撤销选中设备", false);
                revokeBtn.ForeColor = DangerColor;
                revokeBtn.Size = new Size(130, 32);
                revokeBtn.Location = new Point(16, 268);
                revokeBtn.Click += delegate {
                    int idx = lb.SelectedIndex;
                    if (idx < 0 || idx >= ids.Count || ids[idx] == null) {
                        MessageBox.Show(dlg, "请选择一台处于[已授权]状态的设备。", "提示");
                        return;
                    }
                    AdminPost("revoke", _json.Serialize(new Dictionary<string, string> { { "deviceId", ids[idx] } }));
                    AppendLog("已撤销设备授权：" + lb.SelectedItem);
                    dlg.Close();
                };
                dlg.Controls.Add(revokeBtn);

                Button closeBtn = MakeButton("关闭", true);
                closeBtn.Size = new Size(90, 32);
                closeBtn.Location = new Point(398, 268);
                closeBtn.Click += delegate { dlg.Close(); };
                dlg.Controls.Add(closeBtn);

                dlg.ShowDialog(this);
            } catch (Exception ex) {
                MessageBox.Show(this, "获取设备列表失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }
}
