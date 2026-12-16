// Karaokê para Windows 10/11 — por @sidneyamorim
// Janela própria (WebView2, o motor do Edge), sem navegador. Roda o servidor do Karaokê
// (servidor\servidor.ps1) escondido, que serve o player e recebe os pedidos e reações dos celulares,
// e mostra o player nesta janela. O telão ("Abrir telão") é uma segunda janela, que vai sozinha
// para a outra tela (TV/projetor) em tela cheia. A música toca com som sem precisar de clique.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Karaoke
{
    static class Programa
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var unico = new Mutex(true, "Karaoke.sidneyamorim", out bool primeiro))
            {
                if (!primeiro)
                {
                    MessageBox.Show("O Karaokê já está aberto (veja na barra de tarefas).", "Karaokê");
                    return;
                }
                Application.Run(new Principal());
            }
        }
    }

    class Principal : Form
    {
        static readonly string Pasta = AppDomain.CurrentDomain.BaseDirectory;
        static readonly string Dados = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Karaoke");
        static readonly Color Fundo = Color.FromArgb(8, 6, 11);

        readonly WebView2 web;
        CoreWebView2Environment ambiente;
        Process servidor;
        string relatorio = "";
        Form telao;
        WebView2 webTelao;
        readonly Microfone mic = new Microfone();   // pontuação: o app escuta e manda o som para a página
        readonly Dictionary<Form, CoreWebView2> ouvintes = new Dictionary<Form, CoreWebView2>();  // janelas com a pontuação ligada
        readonly ConcurrentDictionary<Form, long> micPendente = new ConcurrentDictionary<Form, long>();  // hora da amostra a caminho (0 = nenhuma)
        string micNome;                             // microfone aberto agora ("" = o padrão)

        public Principal()
        {
            Text = "Karaokê";
            BackColor = Fundo;
            Size = new Size(1280, 800);
            MinimumSize = new Size(900, 600);
            StartPosition = FormStartPosition.CenterScreen;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Fundo };
            Controls.Add(web);
            Load += async (s, e) => await Iniciar();
            FormClosed += (s, e) => { mic.Desligar(); PararServidor(); };
        }

        async Task Iniciar()
        {
            try
            {
                Directory.CreateDirectory(Dados);
                // Sem economia de energia nas janelas: coberto por outra janela (o notebook por cima do telão,
                // numa tela só) o WebView parava a animação — a barra e a letra congelavam e a nota não contava.
                var opcoes = new CoreWebView2EnvironmentOptions(
                    "--autoplay-policy=no-user-gesture-required" +
                    " --disable-features=CalculateNativeWinOcclusion" +
                    " --disable-backgrounding-occluded-windows" +
                    " --disable-renderer-backgrounding" +
                    " --disable-background-timer-throttling");
                ambiente = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Dados, "Janela"), opcoes);
                await web.EnsureCoreWebView2Async(ambiente);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                if (MessageBox.Show("Falta um componente do Windows (Microsoft Edge WebView2).\n\nQuer abrir a página da Microsoft para instalar? Depois, abra o Karaokê de novo.",
                        "Karaokê", MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                    Abrir("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
                Close();
                return;
            }
            Configurar(web.CoreWebView2, this);
            web.CoreWebView2.NavigateToString(Carregando);

            string url = await Task.Run(() => IniciarServidor());
            if (url == null)
            {
                MessageBox.Show("Não consegui iniciar o Karaokê.\n\n" + relatorio.Trim(), "Karaokê", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                Close();
                return;
            }
            web.CoreWebView2.Navigate(url);
        }

        // ------------------------------------------------------------ servidor (servidor.ps1, escondido)
        string IniciarServidor()
        {
            string ps1 = Path.Combine(Pasta, "servidor", "servidor.ps1");
            string powershell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            var info = new ProcessStartInfo(powershell, "-NoProfile -ExecutionPolicy Bypass -File \"" + ps1 + "\" -SemNavegador")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                WorkingDirectory = Pasta,
            };
            var log = new StringBuilder();
            var pronto = new TaskCompletionSource<string>();
            try
            {
                servidor = Process.Start(info);
            }
            catch (Exception e)
            {
                relatorio = e.Message;
                return null;
            }
            servidor.OutputDataReceived += (s, e) =>
            {
                if (e.Data == null) { pronto.TrySetResult(null); return; }
                lock (log) log.AppendLine(e.Data);
                if (e.Data.StartsWith("KARAOKE_PRONTO ")) pronto.TrySetResult(e.Data.Substring(15).Trim());
            };
            servidor.ErrorDataReceived += (s, e) => { if (e.Data != null) lock (log) log.AppendLine(e.Data); };
            servidor.BeginOutputReadLine();
            servidor.BeginErrorReadLine();
            if (pronto.Task.Wait(40000) && pronto.Task.Result != null) return pronto.Task.Result;
            lock (log) relatorio = log.ToString();
            if (relatorio.Length > 1500) relatorio = relatorio.Substring(relatorio.Length - 1500);
            PararServidor();
            return null;
        }

        void PararServidor()
        {
            try { if (servidor != null && !servidor.HasExited) servidor.Kill(); } catch { }
        }

        // ------------------------------------------------------------ janelas
        void Configurar(CoreWebView2 c, Form janela)
        {
            _ = c.AddScriptToExecuteOnDocumentCreatedAsync("window.KARAOKE_NATIVO = true;");
            c.Settings.IsStatusBarEnabled = false;
            c.Settings.AreDevToolsEnabled = false;
            c.Settings.IsZoomControlEnabled = true;
            c.PermissionRequested += (s, e) =>
            {
                if (Local(e.Uri) && e.PermissionKind == CoreWebView2PermissionKind.Microphone)
                    e.State = CoreWebView2PermissionState.Allow;   // pontuação (nota pelo microfone)
            };
            c.NewWindowRequested += NovaJanela;
            c.WebMessageReceived += (s, e) =>
            {
                string m = null;
                try { m = e.TryGetWebMessageAsString(); } catch { }
                if (m == "telao") MostrarTelao();
                else if (m != null && m.StartsWith("mic:")) TratarMic(c, janela, m);
            };
            c.ContainsFullScreenElementChanged += (s, e) => TelaCheia(janela, c.ContainsFullScreenElement);
            c.WindowCloseRequested += (s, e) => janela.Close();
            c.NavigationStarting += (s, e) =>
            {
                if (!Local(e.Uri)) { e.Cancel = true; Abrir(e.Uri); }  // links de fora: navegador padrão
            };
        }

        async void NovaJanela(object remetente, CoreWebView2NewWindowRequestedEventArgs e)
        {
            if (!Local(e.Uri)) { e.Handled = true; Abrir(e.Uri); return; }
            if (telao != null && !telao.IsDisposed) { e.Handled = true; MostrarTelao(); return; }
            var adiar = e.GetDeferral();
            try
            {
                telao = new Form { Text = "Karaokê — Telão", BackColor = Fundo, Icon = Icon, StartPosition = FormStartPosition.Manual };
                webTelao = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Fundo };
                telao.Controls.Add(webTelao);
                // outra tela ligada (TV/projetor)? o telão vai para ela, em tela cheia
                var aqui = Screen.FromControl(this);
                var outra = Screen.AllScreens.FirstOrDefault(x => x.DeviceName != aqui.DeviceName);
                if (outra != null)
                {
                    telao.FormBorderStyle = FormBorderStyle.None;
                    telao.Bounds = outra.Bounds;
                }
                else
                {
                    telao.Size = new Size(1280, 720);
                    telao.StartPosition = FormStartPosition.CenterScreen;
                }
                telao.FormClosed += (s, a) =>
                {
                    PararDeOuvir((Form)s);
                    telao = null; webTelao = null;
                };
                telao.Show();
                await webTelao.EnsureCoreWebView2Async(ambiente);
                Configurar(webTelao.CoreWebView2, telao);
                e.NewWindow = webTelao.CoreWebView2;
                e.Handled = true;
            }
            finally
            {
                adiar.Complete();
            }
        }

        // ------------------------------------------------------------ microfone da pontuação
        // Um só microfone para as duas janelas: o som vai para todas as que ligaram a pontuação (notebook e
        // telão), e ele só desliga quando a última desliga. Antes ia só para a última que pediu, e a outra
        // ficava "ligada" recebendo silêncio.
        void TratarMic(CoreWebView2 c, Form janela, string m)
        {
            if (m == "mic:lista")
                _ = c.ExecuteScriptAsync("PontuacaoKaraoke.__lista(" + Microfone.ListaJson() + ")");
            else if (m.StartsWith("mic:ligar:"))
            {
                string nome = m.Substring(10), r = null;
                lock (ouvintes) ouvintes[janela] = c;
                if (!mic.Ligado || nome != micNome)   // outro microfone escolhido: troca para todas as janelas
                {
                    r = mic.Ligar(nome, this, Entregar);
                    micNome = r == null ? nome : null;
                    if (r != null) lock (ouvintes) ouvintes.Clear();
                }
                _ = c.ExecuteScriptAsync("PontuacaoKaraoke.__estado('" + (r ?? "ok") + "')");
            }
            else if (m == "mic:desligar")
                PararDeOuvir(janela);
            else if (m.StartsWith("mic:log:"))
                Microfone.Registrar("página: " + m.Substring(8));
        }

        void PararDeOuvir(Form janela)
        {
            bool vazio;
            lock (ouvintes) { ouvintes.Remove(janela); vazio = ouvintes.Count == 0; }
            if (vazio) { mic.Desligar(); micNome = null; }
        }

        // chamado pela leitura do microfone (outra thread): leva as amostras para cada janela que ouve
        void Entregar(string js)
        {
            KeyValuePair<Form, CoreWebView2>[] lista;
            lock (ouvintes) lista = ouvintes.ToArray();
            foreach (var o in lista) EntregarA(o.Key, o.Value, js);
        }

        void EntregarA(Form janela, CoreWebView2 c, string js)
        {
            // uma entrega por vez em cada janela; se uma ficar pendurada (página recarregando), libera depois de 1 s
            long agora = DateTime.UtcNow.Ticks, antes = micPendente.GetOrAdd(janela, 0);
            if (antes != 0 && agora - antes < TimeSpan.TicksPerSecond) return;
            if (!micPendente.TryUpdate(janela, agora, antes)) return;
            try
            {
                janela.BeginInvoke((Action)(async () =>
                {
                    try { await c.ExecuteScriptAsync(js); } catch { }
                    finally { micPendente[janela] = 0; }
                }));
            }
            catch { micPendente[janela] = 0; }
        }

        void MostrarTelao()
        {
            if (telao == null || telao.IsDisposed) return;
            if (telao.WindowState == FormWindowState.Minimized) telao.WindowState = FormWindowState.Normal;
            telao.Activate();
            telao.BringToFront();
        }

        // tela cheia pedida pela página (botão ⛶ ou tecla F)
        static void TelaCheia(Form j, bool ligar)
        {
            if (ligar)
            {
                if (j.Tag == null) j.Tag = Tuple.Create(j.FormBorderStyle, j.WindowState, j.Bounds);
                j.FormBorderStyle = FormBorderStyle.None;
                j.WindowState = FormWindowState.Normal;
                j.Bounds = Screen.FromControl(j).Bounds;
            }
            else if (j.Tag is Tuple<FormBorderStyle, FormWindowState, Rectangle> antes)
            {
                j.FormBorderStyle = antes.Item1;
                j.Bounds = antes.Item3;
                j.WindowState = antes.Item2;
                j.Tag = null;
            }
        }

        static bool Local(string endereco)
        {
            if (string.IsNullOrEmpty(endereco) || endereco.StartsWith("about:") || endereco.StartsWith("data:")) return true;
            return Uri.TryCreate(endereco, UriKind.Absolute, out var u) && (u.Host == "localhost" || u.Host == "127.0.0.1");
        }

        static void Abrir(string endereco)
        {
            try { Process.Start(new ProcessStartInfo(endereco) { UseShellExecute = true }); } catch { }
        }

        const string Carregando = @"<!DOCTYPE html><html><body style=""margin:0;height:100vh;display:grid;place-items:center;background:#08060b;color:#f4f1fa;font:600 28px Segoe UI,sans-serif"">
<div style=""text-align:center"">Karaokê<span style=""color:#ffc83d"">♪</span><div style=""font:400 15px Segoe UI,sans-serif;color:#6f6a7e;margin-top:10px"">abrindo…</div></div></body></html>";
    }
}
