// Lanzador de Kiosco (ADR 009, secciones 9, 10 y 14).
// C# para .NET Framework 4.7.2, WinForms, sin paquetes externos, un solo archivo.
// Lee estado\instalacion.json, espera a que la API responda, comprueba que quien atiende
// es nuestro node.exe y abre Edge en modo aplicación. Si algo falla ofrece Reparar,
// Reintentar y Guardar informe para soporte. No guarda ni muestra secretos.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Kiosco")]
[assembly: AssemblyProduct("Kiosco")]
[assembly: AssemblyDescription("Kiosco")]
[assembly: AssemblyCompany("Kiosco")]
[assembly: AssemblyCopyright("Kiosco")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: AssemblyInformationalVersion("1.0.0")]

namespace KioscoLauncher
{
    // ---------------------------------------------------------------- colores y medidas
    static class Theme
    {
        // Equivalentes aproximados de los tokens de apps/web (oklch) para WinForms.
        public static readonly Color Bg = ColorTranslator.FromHtml("#f7f5ef");
        public static readonly Color Surface = ColorTranslator.FromHtml("#fdfcf9");
        public static readonly Color Border = ColorTranslator.FromHtml("#c8c5b6");
        public static readonly Color Text = ColorTranslator.FromHtml("#1c2a24");
        public static readonly Color Muted = ColorTranslator.FromHtml("#4a5a52");
        public static readonly Color Primary = ColorTranslator.FromHtml("#055c3e");
        public static readonly Color PrimaryHover = ColorTranslator.FromHtml("#044a32");
        public static readonly Color PrimaryActive = ColorTranslator.FromHtml("#033b28");
        public static readonly Color OnPrimary = ColorTranslator.FromHtml("#fcfcf8");
        public static readonly Color PrimarySoft = ColorTranslator.FromHtml("#d6eadf");
        public static readonly Color Focus = ColorTranslator.FromHtml("#1d5fd1");
        public const string FontName = "Segoe UI";
    }

    // ---------------------------------------------------------------- registro propio
    static class Log
    {
        static readonly object Gate = new object();
        static string path;

        public static string FilePath
        {
            get
            {
                if (path == null)
                {
                    string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Kiosco");
                    path = Path.Combine(dir, "lanzador.log");
                }
                return path;
            }
        }

        // Nunca escribir contraseñas ni claves acá: solo hechos y códigos.
        public static void Write(string msg)
        {
            try
            {
                lock (Gate)
                {
                    string dir = Path.GetDirectoryName(FilePath);
                    Directory.CreateDirectory(dir);
                    FileInfo fi = new FileInfo(FilePath);
                    if (fi.Exists && fi.Length > 200 * 1024)
                    {
                        string old = FilePath + ".1";
                        if (File.Exists(old)) File.Delete(old);
                        File.Move(FilePath, old);
                    }
                    File.AppendAllText(FilePath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + msg + Environment.NewLine, Encoding.UTF8);
                }
            }
            catch { /* el registro nunca debe romper el lanzador */ }
        }
    }

    // ---------------------------------------------------------------- lectura del estado
    class InstallState
    {
        public bool Exists;
        public string Fase;
        public string Version;
        public int ApiPort;
        public bool Ready { get { return Exists && Fase == "LISTA" && ApiPort > 0 && ApiPort < 65536; } }
    }

    static class Paths
    {
        public static string ProgramData { get { return Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData); } }
        public static string StateDir { get { return Path.Combine(ProgramData, "Kiosco", "estado"); } }
        public static string InstallJson { get { return Path.Combine(StateDir, "instalacion.json"); } }
        public static string RepairJson { get { return Path.Combine(StateDir, "reparacion.json"); } }
        public static string ReportsDir { get { return Path.Combine(StateDir, "informes"); } }
        public static string LauncherDir { get { return AppDomain.CurrentDomain.BaseDirectory; } }
    }

    static class StateReader
    {
        public static Dictionary<string, object> ReadJson(string file)
        {
            try
            {
                if (!File.Exists(file)) return null;
                string text;
                using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (var sr = new StreamReader(fs, Encoding.UTF8)) text = sr.ReadToEnd();
                return new JavaScriptSerializer().DeserializeObject(text) as Dictionary<string, object>;
            }
            catch (Exception ex) { Log.Write("No se pudo leer " + Path.GetFileName(file) + ": " + ex.GetType().Name); return null; }
        }

        public static string Str(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null) return Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture);
            return null;
        }

        public static InstallState ReadInstall()
        {
            var s = new InstallState();
            var d = ReadJson(Paths.InstallJson);
            if (d == null) return s;
            s.Exists = true;
            s.Fase = Str(d, "fase");
            s.Version = Str(d, "version");
            int p;
            if (int.TryParse(Str(d, "apiPort"), System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out p)) s.ApiPort = p;
            return s;
        }
    }

    // ---------------------------------------------------------------- quién escucha en el puerto
    static class PortOwner
    {
        [DllImport("iphlpapi.dll", SetLastError = true)]
        static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool order, int af, int tableClass, uint reserved);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int size);

        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr h);

        const int AF_INET = 2;
        const int TCP_TABLE_OWNER_PID_LISTENER = 3;
        const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

        [DllImport("kernel32.dll")]
        static extern bool ProcessIdToSessionId(uint pid, out uint session);

        const int AF_INET6 = 23;

        static bool AllZero(IntPtr p, int off, int n)
        {
            for (int i = 0; i < n; i++) if (Marshal.ReadByte(p, off + i) != 0) return false;
            return true;
        }

        // PIDs de los procesos que escuchan en ese puerto en 127.0.0.1, ::1, 0.0.0.0 o :: (IPv4 e IPv6).
        public static List<uint> ListenerPids(int port)
        {
            var result = new List<uint>();
            foreach (int af in new[] { AF_INET, AF_INET6 })
            {
                int size = 0;
                GetExtendedTcpTable(IntPtr.Zero, ref size, true, af, TCP_TABLE_OWNER_PID_LISTENER, 0);
                IntPtr buf = Marshal.AllocHGlobal(size);
                try
                {
                    uint rc = GetExtendedTcpTable(buf, ref size, true, af, TCP_TABLE_OWNER_PID_LISTENER, 0);
                    if (rc != 0) throw new InvalidOperationException("GetExtendedTcpTable=" + rc);
                    int count = Marshal.ReadInt32(buf);
                    int rowSize = af == AF_INET ? 24 : 56;
                    for (int i = 0; i < count; i++)
                    {
                        IntPtr row = IntPtr.Add(buf, 4 + i * rowSize);
                        uint rawPort; uint pid; bool local;
                        if (af == AF_INET)
                        {
                            // Fila: estado, dirección local, puerto local, dirección remota, puerto remoto, pid.
                            uint addr = (uint)Marshal.ReadInt32(row, 4);
                            rawPort = (uint)Marshal.ReadInt32(row, 8);
                            pid = (uint)Marshal.ReadInt32(row, 20);
                            local = addr == 0x0100007F || addr == 0;
                        }
                        else
                        {
                            // Fila: dirección local (16), ámbito (4), puerto local (4), remota (16), ámbito (4), puerto (4), estado (4), pid (4).
                            rawPort = (uint)Marshal.ReadInt32(row, 20);
                            pid = (uint)Marshal.ReadInt32(row, 52);
                            bool any = AllZero(row, 0, 16);
                            bool loop = AllZero(row, 0, 15) && Marshal.ReadByte(row, 15) == 1;
                            local = any || loop;
                        }
                        int localPort = (int)(((rawPort & 0xFF) << 8) | ((rawPort >> 8) & 0xFF));
                        if (localPort == port && local && !result.Contains(pid)) result.Add(pid);
                    }
                }
                finally { Marshal.FreeHGlobal(buf); }
            }
            return result;
        }

        public static string ImagePath(uint pid)
        {
            IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
            if (h == IntPtr.Zero) return null;
            try
            {
                var sb = new StringBuilder(1024);
                int n = sb.Capacity;
                return QueryFullProcessImageName(h, 0, sb, ref n) ? sb.ToString() : null;
            }
            finally { CloseHandle(h); }
        }

        static string Norm(string p)
        {
            try { return Path.GetFullPath(p).TrimEnd('\\').ToLowerInvariant(); } catch { return p.ToLowerInvariant(); }
        }

        public static List<string> ExpectedNodePaths()
        {
            var list = new List<string>();
            string pf = Environment.GetEnvironmentVariable("ProgramFiles");
            if (!string.IsNullOrEmpty(pf)) list.Add(Norm(Path.Combine(pf, "Kiosco", "node", "node.exe")));
            list.Add(Norm(Path.Combine(Paths.LauncherDir, "..", "node", "node.exe")));
            return list;
        }

        // 1 = es nuestro node.exe, 0 = es otro programa, -1 = no se pudo determinar.
        public static int Check(int port)
        {
            try
            {
                var pids = ListenerPids(port);
                if (pids.Count == 0) { Log.Write("Verificación de dueño: nadie escucha en el puerto " + port); return -1; }
                var expected = ExpectedNodePaths();
                foreach (uint pid in pids)
                {
                    string img = ImagePath(pid);
                    if (img == null)
                    {
                        // Imagen ilegible: solo se acepta si es un servicio (sesión 0); en la sesión del usuario se trata como ajeno.
                        uint session;
                        if (ProcessIdToSessionId(pid, out session) && session == 0)
                        {
                            Log.Write("Verificación de dueño: el proceso " + pid + " es un servicio (sesión 0) y no se puede leer; lo acepto");
                            continue;
                        }
                        Log.Write("Verificación de dueño: no se puede leer el proceso " + pid + " y no es un servicio; lo trato como ajeno");
                        return 0;
                    }
                    if (!expected.Contains(Norm(img)))
                    {
                        Log.Write("Verificación de dueño: el puerto " + port + " lo atiende otro programa (" + img + ")");
                        return 0;
                    }
                }
                return 1;
            }
            catch (Exception ex)
            {
                Log.Write("Verificación de dueño no disponible: " + ex.GetType().Name + "; sigo igual");
                return -1;
            }
        }
    }

    // ---------------------------------------------------------------- salud de la API
    static class Health
    {
        public static string LastResult = "sin datos";

        public static bool Check(int port)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                req.Proxy = null;
                req.Timeout = 2000;
                req.ReadWriteTimeout = 2000;
                req.AllowAutoRedirect = false;
                req.KeepAlive = false;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    LastResult = DateTime.Now.ToString("s") + " HTTP " + (int)resp.StatusCode;
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch (WebException ex)
            {
                var r = ex.Response as HttpWebResponse;
                LastResult = DateTime.Now.ToString("s") + (r != null ? " HTTP " + (int)r.StatusCode : " sin respuesta (" + ex.Status + ")");
                return false;
            }
            catch (Exception ex)
            {
                LastResult = DateTime.Now.ToString("s") + " error " + ex.GetType().Name;
                return false;
            }
        }
    }

    // ---------------------------------------------------------------- Edge
    static class Browser
    {
        public static string FindEdge()
        {
            string[] keys = { @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe", @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" };
            foreach (var hive in new[] { RegistryHive.LocalMachine, RegistryHive.CurrentUser })
                foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
                    foreach (string k in keys)
                    {
                        try
                        {
                            using (var bk = RegistryKey.OpenBaseKey(hive, view))
                            using (var sub = bk.OpenSubKey(k))
                            {
                                if (sub == null) continue;
                                string p = sub.GetValue(null) as string;
                                if (!string.IsNullOrEmpty(p)) { p = p.Trim('"'); if (File.Exists(p)) return p; }
                            }
                        }
                        catch { }
                    }
            foreach (string v in new[] { "ProgramFiles(x86)", "ProgramFiles" })
            {
                string root = Environment.GetEnvironmentVariable(v);
                if (string.IsNullOrEmpty(root)) continue;
                string p = Path.Combine(root, "Microsoft", "Edge", "Application", "msedge.exe");
                if (File.Exists(p)) return p;
            }
            return null;
        }

        // Devuelve true si abrió Edge; false si abrió el navegador predeterminado.
        public static bool Open(int port)
        {
            string url = "http://127.0.0.1:" + port + "/";
            string edge = FindEdge();
            if (edge != null)
            {
                string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Kiosco", "Edge");
                var psi = new ProcessStartInfo(edge,
                    "--app=" + url + " --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check --disable-features=Translate,msEdgeTranslate");
                psi.UseShellExecute = false;
                Process.Start(psi);
                Log.Write("Edge abierto");
                return true;
            }
            Log.Write("Edge no encontrado; abro el navegador predeterminado");
            var p2 = new ProcessStartInfo(url);
            p2.UseShellExecute = true;
            Process.Start(p2);
            return false;
        }
    }

    // ---------------------------------------------------------------- tareas programadas (COM)
    static class Tasks
    {
        static object Call(object o, string name, params object[] args)
        {
            try { return o.GetType().InvokeMember(name, BindingFlags.InvokeMethod | BindingFlags.GetProperty, null, o, args); }
            catch (TargetInvocationException e) { throw e.InnerException ?? e; }
        }

        // Dispara \Kiosco\<name>. Devuelve "ok", "missing" o "error".
        public static string Run(string name)
        {
            try
            {
                Type t = Type.GetTypeFromProgID("Schedule.Service");
                if (t == null) return "error";
                object svc = Activator.CreateInstance(t);
                Call(svc, "Connect", Type.Missing, Type.Missing, Type.Missing, Type.Missing);
                object folder;
                try { folder = Call(svc, "GetFolder", "\\Kiosco"); }
                catch (Exception ex) { Log.Write("Carpeta de tareas no encontrada: " + ex.GetType().Name); return "missing"; }
                object task;
                try { task = Call(folder, "GetTask", name); }
                catch (Exception ex) { Log.Write("Tarea " + name + " no encontrada: " + ex.GetType().Name); return "missing"; }
                Call(task, "Run", new object[] { null });
                Log.Write("Tarea " + name + " disparada");
                return "ok";
            }
            catch (Exception ex)
            {
                Log.Write("No se pudo disparar la tarea " + name + ": " + ex.GetType().Name + " " + ex.Message);
                return "error";
            }
        }
    }

    // ---------------------------------------------------------------- reparación e informe
    class RepairProgress { public string Estado; public int Paso; public int Total; public string Mensaje; public bool Fresh; }

    static class Support
    {
        public static RepairProgress ReadRepair(DateTimeOffset since)
        {
            var d = StateReader.ReadJson(Paths.RepairJson);
            var r = new RepairProgress();
            if (d == null) return r;
            DateTimeOffset ts;
            if (!DateTimeOffset.TryParse(StateReader.Str(d, "ts") ?? "", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out ts)) return r;
            if (ts <= since) return r;
            r.Fresh = true;
            r.Estado = StateReader.Str(d, "estado");
            int n;
            if (int.TryParse(StateReader.Str(d, "paso"), out n)) r.Paso = n;
            if (int.TryParse(StateReader.Str(d, "total"), out n)) r.Total = n;
            r.Mensaje = StateReader.Str(d, "mensaje");
            return r;
        }

        public static string NewestReport(DateTime sinceUtc)
        {
            try
            {
                if (!Directory.Exists(Paths.ReportsDir)) return null;
                return new DirectoryInfo(Paths.ReportsDir).GetFiles("*.zip")
                    .Where(f => f.LastWriteTimeUtc > sinceUtc)
                    .OrderByDescending(f => f.LastWriteTimeUtc).Select(f => f.FullName).FirstOrDefault();
            }
            catch { return null; }
        }

        // Informe mínimo con lo que el usuario puede leer (sin secretos) cuando la tarea no existe.
        public static void BuildMinimalReport(string zipPath)
        {
            using (var zip = ZipFile.Open(zipPath, ZipArchiveMode.Create))
            {
                try
                {
                    if (Directory.Exists(Paths.StateDir))
                        foreach (string f in Directory.GetFiles(Paths.StateDir, "*.json"))
                        {
                            try
                            {
                                var e = zip.CreateEntry("estado/" + Path.GetFileName(f));
                                using (var o = e.Open())
                                using (var fs = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) fs.CopyTo(o);
                            }
                            catch { }
                        }
                }
                catch { }
                AddText(zip, "windows.txt", "Windows: " + Environment.OSVersion + Environment.NewLine +
                    "64 bits: " + Environment.Is64BitOperatingSystem + Environment.NewLine +
                    "Fecha: " + DateTime.Now.ToString("s"));
                AddText(zip, "ultimo-health.txt", Health.LastResult);
                try { if (File.Exists(Log.FilePath)) { var e = zip.CreateEntry("lanzador.log"); using (var o = e.Open()) { byte[] b = File.ReadAllBytes(Log.FilePath); o.Write(b, 0, b.Length); } } } catch { }
                AddText(zip, "LEEME.txt", "Informe mínimo armado por el lanzador porque la tarea de informes no está disponible.");
            }
        }

        static void AddText(ZipArchive zip, string name, string text)
        {
            var e = zip.CreateEntry(name);
            using (var w = new StreamWriter(e.Open(), new UTF8Encoding(false))) w.Write(text);
        }

        // Pide el informe, lo copia al escritorio y devuelve el nombre del archivo (o null si falló).
        public static string SaveReport()
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string name = "Informe Kiosco " + DateTime.Now.ToString("yyyy-MM-dd HH-mm") + ".zip";
            string dest = Path.Combine(desktop, name);
            DateTime requested = DateTime.UtcNow.AddSeconds(-2);
            string run = Tasks.Run("Informe");
            string source = null;
            if (run == "ok")
            {
                DateTime limit = DateTime.UtcNow.AddMinutes(2);
                while (DateTime.UtcNow < limit && source == null)
                {
                    Thread.Sleep(1000);
                    source = NewestReport(requested);
                }
                if (source != null)
                {
                    // Esperar un instante a que la tarea termine de escribir el archivo.
                    for (int i = 0; i < 10; i++)
                    {
                        try { File.Copy(source, dest, true); Log.Write("Informe copiado al escritorio"); return name; }
                        catch (IOException) { Thread.Sleep(500); }
                    }
                    Log.Write("No se pudo copiar el informe de soporte");
                }
                else Log.Write("La tarea de informe no dejó ningún archivo en 2 minutos");
            }
            try
            {
                if (File.Exists(dest)) File.Delete(dest);
                BuildMinimalReport(dest);
                Log.Write("Informe mínimo armado en el escritorio");
                return name;
            }
            catch (Exception ex) { Log.Write("No se pudo armar el informe mínimo: " + ex.GetType().Name); return null; }
        }
    }

    // ---------------------------------------------------------------- controles dibujados a mano
    class KButton : Button
    {
        public bool IsPrimary;
        public bool ForceFocus; // solo para capturas de pantalla
        bool hover, down;
        float scale = 1f;
        const int Inset = 4; // espacio para el anillo de foco

        public KButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            TabStop = true;
            Cursor = Cursors.Hand;
        }
        public void SetScale(float s) { scale = s; }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { down = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; Invalidate(); base.OnMouseUp(e); }
        protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
        protected override void OnLostFocus(EventArgs e) { Invalidate(); base.OnLostFocus(e); }
        protected override bool IsInputKey(Keys k) { return k == Keys.Enter || base.IsInputKey(k); }
        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Enter) { e.Handled = true; e.SuppressKeyPress = true; PerformClick(); return; }
            base.OnKeyDown(e);
        }

        static GraphicsPath Round(RectangleF r, float rad)
        {
            var p = new GraphicsPath();
            float d = rad * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Theme.Bg);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            float inset = Inset * scale;
            var rect = new RectangleF(inset, inset, Width - 2 * inset - 1, Height - 2 * inset - 1);
            Color fill = IsPrimary ? (down ? Theme.PrimaryActive : hover ? Theme.PrimaryHover : Theme.Primary)
                                   : (down ? Theme.PrimarySoft : hover ? Theme.PrimarySoft : Theme.Surface);
            Color fg = IsPrimary ? Theme.OnPrimary : Theme.Text;
            using (var path = Round(rect, 10 * scale))
            using (var b = new SolidBrush(fill))
            {
                g.FillPath(b, path);
                if (!IsPrimary) using (var pen = new Pen(Theme.Border, Math.Max(1f, scale))) g.DrawPath(pen, path);
            }
            var flags = TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding;
            TextRenderer.DrawText(g, Text, Font, Rectangle.Round(rect), fg, flags);
            if (Focused || ForceFocus)
            {
                // Foco visible: anillo azul separado del botón.
                var ring = new RectangleF(rect.X - 3 * scale, rect.Y - 3 * scale, rect.Width + 6 * scale, rect.Height + 6 * scale);
                using (var path = Round(ring, 13 * scale))
                using (var pen = new Pen(Theme.Focus, 2.5f * scale)) g.DrawPath(pen, path);
            }
        }
    }

    class KBar : Control
    {
        public bool Frozen; // para capturas
        float phase;
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        public KBar()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            TabStop = false;
            timer.Interval = 33;
            timer.Tick += delegate { phase += 0.033f / 2.6f; if (phase > 1f) phase -= 1f; Invalidate(); };
        }
        public void SetPhase(float p) { phase = p; Invalidate(); }
        protected override void OnVisibleChanged(EventArgs e)
        {
            if (Visible && !Frozen) timer.Start(); else timer.Stop();
            base.OnVisibleChanged(e);
        }
        protected override void Dispose(bool disposing) { if (disposing) timer.Dispose(); base.Dispose(disposing); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Theme.Bg);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float h = Height;
            using (var track = new SolidBrush(Theme.PrimarySoft)) FillPill(g, track, 0, 0, Width, h);
            // Tramo que va y viene, con movimiento suave (seno).
            float segW = Width * 0.32f;
            float t = (float)(0.5 - 0.5 * Math.Cos(phase * 2 * Math.PI));
            float x = (Width - segW) * t;
            using (var seg = new SolidBrush(Theme.Primary)) FillPill(g, seg, x, 0, segW, h);
        }
        static void FillPill(Graphics g, Brush b, float x, float y, float w, float h)
        {
            using (var p = new GraphicsPath())
            {
                float d = h;
                p.AddArc(x, y, d, d, 90, 180);
                p.AddArc(x + w - d, y, d, d, 270, 180);
                p.CloseFigure();
                g.FillPath(b, p);
            }
        }
    }

    class IconBox : Control
    {
        public Icon Source;
        public Image Fallback; // por si el sistema no puede leer el .ico (entradas PNG en Mono)
        public IconBox() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); TabStop = false; }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Theme.Bg);
            e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            if (Source != null) e.Graphics.DrawIcon(Source, new Rectangle(0, 0, Width, Height));
            else if (Fallback != null) e.Graphics.DrawImage(Fallback, new Rectangle(0, 0, Width, Height));
        }
    }

    // ---------------------------------------------------------------- pantalla
    class ScreenDef
    {
        public string Title;
        public bool BigTitle;
        public string Body;
        public bool Bar;
        public string Detail;
        public List<ButtonDef> Buttons = new List<ButtonDef>();
    }
    class ButtonDef { public string Text; public Action Click; public ButtonDef(string t, Action c) { Text = t; Click = c; } }

    class MainForm : Form
    {
        const int ClientW = 560, ClientH = 340, Pad = 32;
        readonly float s;
        readonly IconBox icon = new IconBox();
        readonly Label title = new Label();
        readonly Label body = new Label();
        readonly Label detail = new Label();
        readonly KBar bar = new KBar();
        readonly List<KButton> buttons = new List<KButton>();
        readonly string[] args;
        readonly Font fTitleBig, fTitle, fBody, fSmall, fButton;

        InstallState state;
        int port;
        int generation;      // invalida hilos viejos al cambiar de pantalla
        ScreenDef current, previous;
        readonly bool capture;
        Mutex mutex;
        EventWaitHandle showEvent;
        public bool Aborted;

        public MainForm(string[] a, bool captureMode)
        {
            args = a;
            capture = captureMode;
            AutoScaleMode = AutoScaleMode.None;
            using (var g = CreateGraphics()) s = g.DpiX / 96f;
            if (s < 1f) s = 1f;
            fTitleBig = MakeFont(26, true); fTitle = MakeFont(20, true); fBody = MakeFont(17, false); fSmall = MakeFont(15, false); fButton = MakeFont(17, true);

            Text = "Kiosco";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Theme.Bg;
            ForeColor = Theme.Text;
            ClientSize = new Size(Px(ClientW), Px(ClientH));
            KeyPreview = true;
            DoubleBuffered = true;

            Icon ico = LoadIcon(256);
            if (ico != null) { try { Icon = LoadIcon(32); } catch { } }
            icon.Source = LoadIcon(Px(48) > 64 ? 128 : 64);
            if (icon.Source == null) icon.Fallback = LoadPngFromIco(128);
            icon.SetBounds(Px(Pad), Px(28), Px(48), Px(48));
            foreach (var l in new[] { title, body, detail })
            {
                l.AutoSize = false;
                l.BackColor = Theme.Bg;
                l.UseCompatibleTextRendering = false;
                l.TabStop = false;
            }
            title.ForeColor = Theme.Text; body.ForeColor = Theme.Text; detail.ForeColor = Theme.Muted;
            body.Font = fBody; detail.Font = fSmall;
            Controls.AddRange(new Control[] { icon, title, body, detail, bar });
        }

        Font MakeFont(int px, bool bold)
        {
            return new Font(Theme.FontName, px * s, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel);
        }
        int Px(int v) { return (int)Math.Round(v * s); }

        static Icon LoadIcon(int size)
        {
            try
            {
                using (var st = Assembly.GetExecutingAssembly().GetManifestResourceStream("kiosco.ico"))
                    if (st != null) return new Icon(st, new Size(size, size));
            }
            catch { }
            return null;
        }

        // Lee a mano la entrada PNG más cercana del .ico embebido.
        static Image LoadPngFromIco(int want)
        {
            try
            {
                byte[] d;
                using (var st = Assembly.GetExecutingAssembly().GetManifestResourceStream("kiosco.ico"))
                using (var ms = new MemoryStream()) { st.CopyTo(ms); d = ms.ToArray(); }
                int n = BitConverter.ToUInt16(d, 4), best = -1, bestSize = 0;
                for (int i = 0; i < n; i++)
                {
                    int o = 6 + 16 * i, sz = d[o] == 0 ? 256 : d[o];
                    int len = BitConverter.ToInt32(d, o + 8), off = BitConverter.ToInt32(d, o + 12);
                    bool png = len > 8 && d[off] == 0x89 && d[off + 1] == 0x50;
                    if (png && (best < 0 || Math.Abs(sz - want) < Math.Abs(bestSize - want))) { best = i; bestSize = sz; }
                }
                if (best < 0) return null;
                int o2 = 6 + 16 * best;
                int l2 = BitConverter.ToInt32(d, o2 + 8), f2 = BitConverter.ToInt32(d, o2 + 12);
                return Image.FromStream(new MemoryStream(d, f2, l2));
            }
            catch { return null; }
        }

        // ------------------------------------------------------ dibujo de pantallas
        void Show(ScreenDef def)
        {
            previous = current;
            current = def;
            SuspendLayout();
            // Pantallas de espera (sin botones): el bloque va centrado en vertical.
            int dy = def.Bar ? Px(72) : 0;
            icon.SetBounds(Px(Pad), Px(28) + dy, Px(48), Px(48));
            title.Font = def.BigTitle ? fTitleBig : fTitle;
            title.Text = def.Title;
            title.SetBounds(Px(Pad + 48 + 16), Px(28) + dy, Px(ClientW - Pad * 2 - 64), Px(48));
            title.TextAlign = ContentAlignment.MiddleLeft;

            foreach (var b in buttons) { Controls.Remove(b); b.Dispose(); }
            buttons.Clear();

            if (def.Bar)
            {
                body.Visible = false;
                bar.Visible = true;
                bar.SetBounds(Px(Pad), Px(116) + dy, Px(ClientW - Pad * 2), Px(6));
                detail.Visible = true;
                detail.SetBounds(Px(Pad), Px(136) + dy, Px(ClientW - Pad * 2), Px(60));
                detail.Text = def.Detail ?? "";
            }
            else
            {
                bar.Visible = false;
                detail.Visible = false;
                body.Visible = true;
                body.SetBounds(Px(Pad), Px(100), Px(ClientW - Pad * 2), Px(84));
                body.Text = def.Body ?? "";
            }

            int x = Px(Pad), y1 = Px(200), y2 = Px(270), gap = Px(12), inset = Px(4);
            for (int i = 0; i < def.Buttons.Count; i++)
            {
                var d = def.Buttons[i];
                var kb = new KButton();
                kb.SetScale(s);
                kb.IsPrimary = (i == 0);
                kb.Font = fButton;
                kb.Text = d.Text;
                kb.ForceFocus = capture && i == 0;
                int h = i == 0 ? Px(56) : Px(44);
                int w = TextRenderer.MeasureText(d.Text, fButton).Width + Px(48);
                if (w < Px(i == 0 ? 160 : 120)) w = Px(i == 0 ? 160 : 120);
                int bx, by;
                if (i == 0) { bx = x; by = y1; }
                else if (i == 1) { bx = x + buttons[0].Width - 2 * inset + gap; by = y1 + (Px(56) - h) / 2; }
                else { bx = x; by = y2; }
                kb.SetBounds(bx - inset, by - inset, w + 2 * inset, h + 2 * inset);
                var action = d.Click;
                kb.Click += delegate { if (action != null) action(); };
                buttons.Add(kb);
                Controls.Add(kb);
            }
            ResumeLayout(true);
            if (buttons.Count > 0 && !capture) buttons[0].Focus();
            Invalidate(true);
        }

        void SetDetail(string text) { if (current != null && current.Bar) { current.Detail = text; detail.Text = text; } }

        // ------------------------------------------------------ pantallas concretas
        ScreenDef ScrOpening(string detailText)
        {
            return new ScreenDef { Title = "Abriendo Kiosco…", BigTitle = true, Bar = true, Detail = detailText ?? "Esto tarda unos segundos." };
        }
        ScreenDef ScrProblem()
        {
            var d = new ScreenDef { Title = "Kiosco no está respondiendo", Body = "Tus datos están guardados. Tocá Reparar: tarda uno o dos minutos." };
            d.Buttons.Add(new ButtonDef("Reparar", StartRepair));
            d.Buttons.Add(new ButtonDef("Reintentar", StartLaunch));
            d.Buttons.Add(new ButtonDef("Guardar informe para soporte", SaveReport));
            return d;
        }
        ScreenDef ScrRepairing(string detailText)
        {
            return new ScreenDef { Title = "Arreglando Kiosco…", BigTitle = true, Bar = true, Detail = detailText ?? "Esto tarda uno o dos minutos. No apagues la PC." };
        }
        ScreenDef ScrRepairFailed()
        {
            var d = new ScreenDef { Title = "No pudimos arreglarlo solos", Body = "Tus datos no se tocaron. Guardá el informe y mandáselo a soporte." };
            d.Buttons.Add(new ButtonDef("Guardar informe para soporte", SaveReport));
            d.Buttons.Add(new ButtonDef("Reintentar", StartLaunch));
            return d;
        }
        ScreenDef ScrTaken()
        {
            var d = new ScreenDef { Title = "Kiosco no pudo abrirse", Body = "Otro programa está ocupando el lugar de Kiosco. Tus datos están a salvo. Tocá Reparar." };
            d.Buttons.Add(new ButtonDef("Reparar", StartRepair));
            d.Buttons.Add(new ButtonDef("Reintentar", StartLaunch));
            d.Buttons.Add(new ButtonDef("Guardar informe para soporte", SaveReport));
            return d;
        }
        ScreenDef ScrNotInstalled()
        {
            var d = new ScreenDef { Title = "Kiosco no está instalado del todo", Body = "Volvé a abrir el instalador para terminarlo." };
            d.Buttons.Add(new ButtonDef("Cerrar", delegate { Close(); }));
            d.Buttons.Add(new ButtonDef("Guardar informe para soporte", SaveReport));
            return d;
        }
        ScreenDef ScrReportSaved(string name)
        {
            var d = new ScreenDef { Title = "Informe guardado", Body = "Guardamos el informe en tu escritorio: " + name + ". Mandáselo a soporte." };
            d.Buttons.Add(new ButtonDef("Cerrar", delegate { Close(); }));
            var back = previous;
            if (back != null && !back.Bar) d.Buttons.Add(new ButtonDef("Volver", delegate { Show(back); }));
            return d;
        }
        ScreenDef ScrReportFailed()
        {
            var d = new ScreenDef { Title = "No pudimos guardar el informe", Body = "No pudimos guardar el informe en tu escritorio. Tus datos están a salvo. Probá de nuevo o llamá a soporte." };
            d.Buttons.Add(new ButtonDef("Reintentar", SaveReport));
            d.Buttons.Add(new ButtonDef("Cerrar", delegate { Close(); }));
            return d;
        }

        // ------------------------------------------------------ arranque
        public void Begin(string captureName)
        {
            if (capture) { ShowCapture(captureName); return; }
            state = StateReader.ReadInstall();
            bool repairFlag = args.Any(a => a.Equals("--reparar", StringComparison.OrdinalIgnoreCase));
            if (!state.Ready)
            {
                Log.Write("Instalación incompleta o ausente (fase=" + (state.Fase ?? "?") + ")");
                Show(ScrNotInstalled());
                return;
            }
            port = state.ApiPort;
            Log.Write("Inicio. versión=" + state.Version + " apiPort=" + port + (repairFlag ? " --reparar" : ""));
            if (repairFlag) StartRepair(); else StartLaunch();
        }

        void ShowCapture(string name)
        {
            switch (name)
            {
                case "abriendo": Show(ScrOpening(null)); bar.Frozen = true; bar.SetPhase(0.3f); break;
                case "abriendo-lento": Show(ScrOpening("Está tardando un poco más de lo normal…")); bar.Frozen = true; bar.SetPhase(0.6f); break;
                case "problema": Show(ScrProblem()); break;
                case "reparando": Show(ScrRepairing("Paso 3 de 7: Revisando que todo esté en su lugar")); bar.Frozen = true; bar.SetPhase(0.45f); break;
                case "reparado": Show(ScrOpening("Ya está arreglado. Abriendo Kiosco…")); bar.Frozen = true; bar.SetPhase(0.8f); break;
                case "error": Show(ScrRepairFailed()); break;
                case "ocupado": Show(ScrTaken()); break;
                case "noinstalado": Show(ScrNotInstalled()); break;
                case "informe": Show(ScrReportSaved("Informe Kiosco 2026-12-18 09-30.zip")); break;
                default: throw new ArgumentException("captura desconocida: " + name);
            }
        }

        public void SetSingleInstance(Mutex m, EventWaitHandle ev)
        {
            mutex = m; showEvent = ev;
            var t = new Thread(delegate ()
            {
                while (true)
                {
                    try { showEvent.WaitOne(); } catch { return; }
                    try { BeginInvoke((Action)BringToFront2); } catch { return; }
                }
            });
            t.IsBackground = true;
            t.Start();
        }

        void BringToFront2()
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            TopMost = true; TopMost = false;
        }

        // ------------------------------------------------------ esperar la API y abrir
        void StartLaunch()
        {
            int gen = ++generation;
            Show(ScrOpening(null));
            var t = new Thread(delegate () { LaunchWorker(gen); });
            t.IsBackground = true;
            t.Start();
        }

        bool Live(int gen) { return gen == generation && !IsDisposed; }
        void Ui(int gen, Action a) { if (!Live(gen)) return; try { BeginInvoke((Action)delegate { if (Live(gen)) a(); }); } catch { } }

        void LaunchWorker(int gen)
        {
            var sw = Stopwatch.StartNew();
            bool slow = false;
            while (sw.Elapsed < TimeSpan.FromSeconds(60))
            {
                if (!Live(gen)) return;
                if (Health.Check(port))
                {
                    Log.Write("API lista en " + (int)sw.Elapsed.TotalSeconds + " s");
                    int owner = PortOwner.Check(port);
                    if (owner == 0) { Ui(gen, delegate { Show(ScrTaken()); }); return; }
                    bool edge;
                    try { edge = Browser.Open(port); }
                    catch (Exception ex)
                    {
                        Log.Write("No se pudo abrir el navegador: " + ex.GetType().Name);
                        Ui(gen, delegate { Show(ScrProblem()); });
                        return;
                    }
                    if (!edge)
                    {
                        Ui(gen, delegate { SetDetail("No encontramos Microsoft Edge: abrimos tu navegador de siempre."); });
                        Thread.Sleep(4000);
                    }
                    else Thread.Sleep(400);
                    Ui(gen, delegate { Aborted = false; Close(); });
                    return;
                }
                if (!slow && sw.Elapsed.TotalSeconds >= 20)
                {
                    slow = true;
                    Ui(gen, delegate { SetDetail("Está tardando un poco más de lo normal…"); });
                }
                Thread.Sleep(1000);
            }
            Log.Write("LAUNCH_TIMEOUT: la API no respondió en 60 s (" + Health.LastResult + ")");
            Ui(gen, delegate { Show(ScrProblem()); });
        }

        // ------------------------------------------------------ reparar
        void StartRepair()
        {
            int gen = ++generation;
            Show(ScrRepairing(null));
            var t = new Thread(delegate () { RepairWorker(gen); });
            t.IsBackground = true;
            t.Start();
        }

        void RepairWorker(int gen)
        {
            DateTimeOffset requested = DateTimeOffset.UtcNow.AddSeconds(-1);
            string run = Tasks.Run("Reparar");
            if (run != "ok")
            {
                Log.Write("REPAIR_FAILED: no se pudo disparar la reparación (" + run + ")");
                Ui(gen, delegate { Show(ScrRepairFailed()); });
                return;
            }
            DateTime limit = DateTime.UtcNow.AddMinutes(3);
            while (DateTime.UtcNow < limit)
            {
                if (!Live(gen)) return;
                var r = Support.ReadRepair(requested);
                if (r.Fresh)
                {
                    if (r.Estado == "ok")
                    {
                        Log.Write("Reparación terminada: ok");
                        Ui(gen, delegate
                        {
                            state = StateReader.ReadInstall();
                            if (state.Ready) port = state.ApiPort;
                            int g2 = ++generation;
                            Show(ScrOpening("Ya está arreglado. Abriendo Kiosco…"));
                            var t = new Thread(delegate () { LaunchWorker(g2); });
                            t.IsBackground = true; t.Start();
                        });
                        return;
                    }
                    if (r.Estado == "error")
                    {
                        Log.Write("REPAIR_FAILED: la reparación terminó con error");
                        Ui(gen, delegate { Show(ScrRepairFailed()); });
                        return;
                    }
                    if (r.Paso > 0 && r.Total > 0)
                    {
                        string txt = "Paso " + r.Paso + " de " + r.Total + (string.IsNullOrEmpty(r.Mensaje) ? "" : ": " + r.Mensaje);
                        Ui(gen, delegate { SetDetail(txt); });
                    }
                }
                Thread.Sleep(1000);
            }
            Log.Write("REPAIR_FAILED: la reparación no terminó en 3 minutos");
            Ui(gen, delegate { Show(ScrRepairFailed()); });
        }

        // ------------------------------------------------------ informe
        void SaveReport()
        {
            int gen = ++generation;
            var back = current;
            Show(new ScreenDef { Title = "Guardando el informe…", BigTitle = false, Bar = true, Detail = "Esto tarda un momento. Se guarda en tu escritorio." });
            previous = back;
            var t = new Thread(delegate ()
            {
                string name = Support.SaveReport();
                Ui(gen, delegate { Show(name != null ? ScrReportSaved(name) : ScrReportFailed()); });
            });
            t.IsBackground = true;
            t.Start();
        }

        // ------------------------------------------------------ teclado
        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Escape) { e.Handled = true; Close(); return; }
            base.OnKeyDown(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            generation++;
            base.OnFormClosed(e);
        }

        // Captura del contenido de la ventana (sin barra de título). Se dibuja control por control
        // para que salga igual en Windows y en Mono (CI en Linux).
        public void SaveCapture(string file)
        {
            Application.DoEvents();
            using (var bmp = new Bitmap(ClientSize.Width, ClientSize.Height))
            {
                using (var g = Graphics.FromImage(bmp)) g.Clear(Theme.Bg);
                foreach (Control c in Controls.Cast<Control>().Reverse())
                {
                    if (!c.Visible || c.Width <= 0 || c.Height <= 0) continue;
                    using (var cb = new Bitmap(c.Width, c.Height))
                    {
                        c.DrawToBitmap(cb, new Rectangle(0, 0, c.Width, c.Height));
                        using (var g = Graphics.FromImage(bmp)) g.DrawImageUnscaled(cb, c.Left, c.Top);
                    }
                }
                bmp.Save(file, System.Drawing.Imaging.ImageFormat.Png);
            }
        }
    }

    // ---------------------------------------------------------------- punto de entrada
    static class Program
    {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        static string Arg(string[] a, string prefix)
        {
            foreach (string x in a) if (x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return x.Substring(prefix.Length).Trim('"');
            return null;
        }

        [STAThread]
        static int Main(string[] args)
        {
            try { if (Environment.OSVersion.Platform == PlatformID.Win32NT) SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                string cap = Arg(args, "--captura=");
                string outFile = Arg(args, "--salida=");
                if (cap != null)
                {
                    if (string.IsNullOrEmpty(outFile)) { Console.Error.WriteLine("Falta --salida=<archivo.png>"); return 2; }
                    using (var f = new MainForm(args, true))
                    {
                        f.Begin(cap);
                        f.Show();
                        Application.DoEvents();
                        f.SaveCapture(outFile);
                    }
                    return 0;
                }

                bool created;
                Mutex mutex = new Mutex(true, @"Local\KioscoLauncher", out created);
                EventWaitHandle ev = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\KioscoLauncherShow");
                if (!created)
                {
                    // Ya hay otro lanzador abierto: lo traemos al frente y salimos.
                    ev.Set();
                    return 0;
                }
                using (var form = new MainForm(args, false))
                {
                    form.SetSingleInstance(mutex, ev);
                    form.Begin(null);
                    Application.Run(form);
                }
                GC.KeepAlive(mutex);
                return 0;
            }
            catch (Exception ex)
            {
                Log.Write("Error inesperado: " + ex.GetType().Name + " " + ex.Message);
                MessageBox.Show("Kiosco no pudo abrirse. Tus datos están a salvo. Volvé a intentarlo o llamá a soporte.", "Kiosco");
                return 1;
            }
        }
    }
}
