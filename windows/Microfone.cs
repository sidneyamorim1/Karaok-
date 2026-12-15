// Microfone da pontuação, capturado pelo próprio app (waveIn do Windows).
// A janela WebView2 dava NotReadableError ao abrir o microfone, embora o mesmo microfone funcionasse
// no Edge. Aqui quem escuta é o app, e as amostras vão para a página (pontuacao.js faz a conta da nota),
// do mesmo jeito que no app do Mac: "mic:lista", "mic:ligar:<nome>", "mic:desligar", "mic:log:<texto>".
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace Karaoke
{
    class Microfone
    {
        const int TAXA = 44100, AMOSTRAS = 2048, BUFFERS = 4;
        const int WAVE_FORMAT_PCM = 1, WHDR_DONE = 1, CALLBACK_NULL = 0;
        static readonly IntPtr WAVE_MAPPER = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential)]
        struct WAVEFORMATEX
        {
            public ushort wFormatTag, nChannels;
            public uint nSamplesPerSec, nAvgBytesPerSec;
            public ushort nBlockAlign, wBitsPerSample, cbSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct WAVEHDR
        {
            public IntPtr lpData;
            public uint dwBufferLength, dwBytesRecorded;
            public IntPtr dwUser;
            public uint dwFlags, dwLoops;
            public IntPtr lpNext, reserved;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct WAVEINCAPS
        {
            public ushort wMid, wPid;
            public uint vDriverVersion;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szPname;
            public uint dwFormats;
            public ushort wChannels, wReserved1;
        }

        [DllImport("winmm.dll")] static extern int waveInGetNumDevs();
        [DllImport("winmm.dll", EntryPoint = "waveInGetDevCapsW", CharSet = CharSet.Unicode)]
        static extern int waveInGetDevCaps(IntPtr id, ref WAVEINCAPS caps, int tamanho);
        [DllImport("winmm.dll")] static extern int waveInOpen(out IntPtr h, IntPtr id, ref WAVEFORMATEX fmt, IntPtr cb, IntPtr inst, int flags);
        [DllImport("winmm.dll")] static extern int waveInPrepareHeader(IntPtr h, IntPtr hdr, int tamanho);
        [DllImport("winmm.dll")] static extern int waveInUnprepareHeader(IntPtr h, IntPtr hdr, int tamanho);
        [DllImport("winmm.dll")] static extern int waveInAddBuffer(IntPtr h, IntPtr hdr, int tamanho);
        [DllImport("winmm.dll")] static extern int waveInStart(IntPtr h);
        [DllImport("winmm.dll")] static extern int waveInReset(IntPtr h);
        [DllImport("winmm.dll")] static extern int waveInClose(IntPtr h);

        static readonly string Log = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Karaoke", "mic.log");
        static readonly object TravaLog = new object();

        /// Diagnóstico: %LOCALAPPDATA%\Karaoke\mic.log (só as últimas ~200 linhas)
        public static void Registrar(string texto)
        {
            try
            {
                lock (TravaLog)
                {
                    var linhas = new List<string>(File.Exists(Log) ? File.ReadAllLines(Log) : new string[0]);
                    linhas.Add("[" + DateTime.Now.ToString("dd/MM HH:mm:ss") + "] " + texto);
                    if (linhas.Count > 200) linhas.RemoveRange(0, linhas.Count - 200);
                    Directory.CreateDirectory(Path.GetDirectoryName(Log));
                    File.WriteAllLines(Log, linhas);
                }
            }
            catch { }
        }

        /// Microfones do Windows: (índice, nome)
        public static List<KeyValuePair<int, string>> Lista()
        {
            var l = new List<KeyValuePair<int, string>>();
            int n = waveInGetNumDevs();
            for (int i = 0; i < n; i++)
            {
                var caps = new WAVEINCAPS();
                if (waveInGetDevCaps(new IntPtr(i), ref caps, Marshal.SizeOf(typeof(WAVEINCAPS))) == 0 && !string.IsNullOrEmpty(caps.szPname))
                    l.Add(new KeyValuePair<int, string>(i, caps.szPname));
            }
            return l;
        }

        /// [{"id":"nome","nome":"nome"}, ...] (o nome serve de id: o índice muda quando se liga outro aparelho)
        public static string ListaJson()
        {
            var sb = new StringBuilder("[");
            foreach (var d in Lista())
            {
                if (sb.Length > 1) sb.Append(',');
                string t = Texto(d.Value);
                sb.Append("{\"id\":").Append(t).Append(",\"nome\":").Append(t).Append('}');
            }
            return sb.Append(']').ToString();
        }

        public static string Texto(string s)
        {
            var sb = new StringBuilder("\"");
            foreach (char c in s ?? "")
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < 0x20 || c == '\u2028' || c == '\u2029') sb.AppendFormat("\\u{0:x4}", (int)c);
                else sb.Append(c);
            }
            return sb.Append('"').ToString();
        }

        IntPtr h = IntPtr.Zero;
        IntPtr[] cabecalhos;
        Thread laco;
        volatile bool ligado;
        public object Dono { get; private set; }   // a janela (CoreWebView2) que está ouvindo
        Action<string> entregar;                  // manda o JavaScript para a janela que ouve

        /// Liga o microfone ("" = o padrão do Windows). Devolve null se deu certo, ou o motivo.
        public string Ligar(string nome, object dono, Action<string> entregarScript)
        {
            Desligar();
            IntPtr id = WAVE_MAPPER;
            if (!string.IsNullOrEmpty(nome))
            {
                var achou = Lista().Find(d => d.Value == nome);
                if (achou.Value != null) id = new IntPtr(achou.Key);
                else Registrar("microfone \"" + nome + "\" não encontrado: usando o padrão");
            }
            var fmt = new WAVEFORMATEX
            {
                wFormatTag = WAVE_FORMAT_PCM, nChannels = 1, nSamplesPerSec = TAXA, wBitsPerSample = 16,
                nBlockAlign = 2, nAvgBytesPerSec = TAXA * 2, cbSize = 0,
            };
            int r = waveInOpen(out h, id, ref fmt, IntPtr.Zero, IntPtr.Zero, CALLBACK_NULL);
            Registrar("ligar \"" + (string.IsNullOrEmpty(nome) ? "(padrão)" : nome) + "\" waveInOpen=" + r + " (0=ok, 4=ocupado)");
            if (r != 0) { h = IntPtr.Zero; return "erro"; }

            int tamHdr = Marshal.SizeOf(typeof(WAVEHDR));
            cabecalhos = new IntPtr[BUFFERS];
            for (int i = 0; i < BUFFERS; i++)
            {
                var hdr = new WAVEHDR { lpData = Marshal.AllocHGlobal(AMOSTRAS * 2), dwBufferLength = AMOSTRAS * 2 };
                cabecalhos[i] = Marshal.AllocHGlobal(tamHdr);
                Marshal.StructureToPtr(hdr, cabecalhos[i], false);
                waveInPrepareHeader(h, cabecalhos[i], tamHdr);
                waveInAddBuffer(h, cabecalhos[i], tamHdr);
            }
            r = waveInStart(h);
            if (r != 0) { Registrar("waveInStart=" + r); Desligar(); return "erro"; }

            Dono = dono;
            entregar = entregarScript;
            ligado = true;
            laco = new Thread(Ler) { IsBackground = true, Name = "Microfone" };
            laco.Start();
            Registrar("escutando");
            return null;
        }

        // Sem callback do Windows (não se pode chamar waveIn dentro dele): confere os buffers a cada 15 ms.
        void Ler()
        {
            int tamHdr = Marshal.SizeOf(typeof(WAVEHDR));
            int offFlags = Marshal.OffsetOf(typeof(WAVEHDR), "dwFlags").ToInt32();
            var amostras = new short[AMOSTRAS];
            var floats = new float[AMOSTRAS];
            var bytes = new byte[AMOSTRAS * 4];
            DateTime ultimoLog = DateTime.MinValue;
            while (ligado)
            {
                bool algum = false;
                foreach (var p in cabecalhos)
                {
                    if (!ligado) break;
                    var hdr = (WAVEHDR)Marshal.PtrToStructure(p, typeof(WAVEHDR));
                    if ((hdr.dwFlags & WHDR_DONE) == 0) continue;
                    algum = true;
                    int n = (int)hdr.dwBytesRecorded / 2;
                    if (n > 0)
                    {
                        Marshal.Copy(hdr.lpData, amostras, 0, n);
                        double soma = 0;
                        for (int i = 0; i < n; i++) { floats[i] = amostras[i] / 32768f; soma += floats[i] * floats[i]; }
                        if ((DateTime.Now - ultimoLog).TotalSeconds > 3)
                        {
                            ultimoLog = DateTime.Now;
                            Registrar("nível: rms=" + Math.Sqrt(soma / n).ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture) + " (" + n + " amostras)");
                        }
                        Buffer.BlockCopy(floats, 0, bytes, 0, n * 4);
                        string b64 = Convert.ToBase64String(bytes, 0, n * 4);
                        entregar?.Invoke("window.PontuacaoKaraoke && PontuacaoKaraoke.__amostras('" + b64 + "', " + TAXA + ")");
                    }
                    Marshal.WriteInt32(p, offFlags, (int)(hdr.dwFlags & ~(uint)WHDR_DONE));
                    if (ligado) waveInAddBuffer(h, p, tamHdr);
                }
                if (!algum) Thread.Sleep(15);
            }
        }

        public void Desligar()
        {
            bool estava = ligado || h != IntPtr.Zero;
            ligado = false;
            if (laco != null && laco != Thread.CurrentThread) laco.Join(500);
            laco = null;
            if (h != IntPtr.Zero)
            {
                waveInReset(h);
                int tamHdr = Marshal.SizeOf(typeof(WAVEHDR));
                if (cabecalhos != null)
                    foreach (var p in cabecalhos)
                    {
                        var hdr = (WAVEHDR)Marshal.PtrToStructure(p, typeof(WAVEHDR));
                        waveInUnprepareHeader(h, p, tamHdr);
                        Marshal.FreeHGlobal(hdr.lpData);
                        Marshal.FreeHGlobal(p);
                    }
                waveInClose(h);
                h = IntPtr.Zero;
            }
            cabecalhos = null;
            Dono = null;
            entregar = null;
            if (estava) Registrar("desligado");
        }
    }
}
