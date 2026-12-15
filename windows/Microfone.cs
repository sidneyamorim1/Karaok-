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
        const int AMOSTRAS = 2048, BUFFERS = 4;
        const int WAVE_FORMAT_PCM = 1, WHDR_DONE = 1, CALLBACK_NULL = 0;
        // WAVE_MAPPER é ((UINT)-1): em 64 bits vale 0xFFFFFFFF, e não -1 de 64 bits
        static readonly IntPtr WAVE_MAPPER = new IntPtr(0xFFFFFFFFL);
        // formatos tentados, nesta ordem (taxa, canais): alguns microfones só abrem em 48000 ou em estéreo,
        // e os fones Bluetooth ("viva-voz") só em 16000 ou 8000
        static readonly int[,] FORMATOS = { { 44100, 1 }, { 48000, 1 }, { 44100, 2 }, { 48000, 2 }, { 32000, 1 }, { 22050, 1 }, { 16000, 1 }, { 8000, 1 } };
        int taxa = 44100, canais = 1;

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
        public object Dono { get; private set; }   // quem ligou (a janela principal do app)
        public bool Ligado => ligado;
        Action<string> entregar;                  // manda o JavaScript para a janela que ouve

        // Abre o aparelho no primeiro formato que ele aceitar. Devolve o código do último waveInOpen (0 = ok).
        int Abrir(IntPtr id, string nome)
        {
            int r = -1;
            for (int f = 0; f < FORMATOS.GetLength(0); f++)
            {
                int t = FORMATOS[f, 0], c = FORMATOS[f, 1];
                var fmt = new WAVEFORMATEX
                {
                    wFormatTag = WAVE_FORMAT_PCM, nChannels = (ushort)c, nSamplesPerSec = (uint)t, wBitsPerSample = 16,
                    nBlockAlign = (ushort)(2 * c), nAvgBytesPerSec = (uint)(t * 2 * c), cbSize = 0,
                };
                r = waveInOpen(out h, id, ref fmt, IntPtr.Zero, IntPtr.Zero, CALLBACK_NULL);
                if (r == 0) { taxa = t; canais = c; Registrar("abriu \"" + nome + "\" em " + t + " Hz, " + c + " canal(is)"); return 0; }
                h = IntPtr.Zero;
                if (r == 4) break;   // ocupado: outro formato não adianta
            }
            Registrar("não abriu \"" + nome + "\": waveInOpen=" + r + " (4=ocupado, 11=parâmetro inválido, 32=formato não aceito)");
            return r;
        }

        /// Liga o microfone ("" = o padrão do Windows). Se o escolhido não abrir, tenta sozinho o padrão
        /// e depois cada microfone do computador. Devolve null se deu certo, ou o motivo.
        public string Ligar(string nome, object dono, Action<string> entregarScript)
        {
            Desligar();
            var lista = Lista();   // lida agora: pega microfones ligados ou desligados depois que o app abriu
            Registrar("microfones: " + (lista.Count == 0 ? "nenhum" : string.Join(", ", lista.ConvertAll(d => "[" + d.Key + "] " + d.Value))));

            // ordem: o escolhido, o padrão do Windows, os outros
            var tentar = new List<KeyValuePair<IntPtr, string>>();
            if (!string.IsNullOrEmpty(nome))
            {
                var achou = lista.Find(d => d.Value == nome);
                if (achou.Value != null) tentar.Add(new KeyValuePair<IntPtr, string>(new IntPtr(achou.Key), achou.Value));
                else Registrar("microfone \"" + nome + "\" não encontrado: usando o padrão");
            }
            tentar.Add(new KeyValuePair<IntPtr, string>(WAVE_MAPPER, "(padrão)"));
            foreach (var d in lista)
                if (string.IsNullOrEmpty(nome) || d.Value != nome) tentar.Add(new KeyValuePair<IntPtr, string>(new IntPtr(d.Key), d.Value));

            int r = -1;
            bool ocupado = false;
            foreach (var t in tentar)
            {
                if ((r = Abrir(t.Key, t.Value)) == 0) break;
                if (r == 4) ocupado = true;
            }
            if (r != 0)
            {
                h = IntPtr.Zero;
                if (lista.Count == 0) return "nenhum";
                if (ocupado) return "erro";
                // há microfone, mas todos recusaram em todos os formatos (11): é o que acontece quando um
                // antivírus (o Kaspersky, por exemplo) bloqueia o microfone de programas que ele não conhece
                Registrar("todos os microfones recusaram: provável bloqueio de antivírus");
                return "bloqueado";
            }

            int bytesBuf = AMOSTRAS * 2 * canais;
            int tamHdr = Marshal.SizeOf(typeof(WAVEHDR));
            cabecalhos = new IntPtr[BUFFERS];
            for (int i = 0; i < BUFFERS; i++)
            {
                var hdr = new WAVEHDR { lpData = Marshal.AllocHGlobal(bytesBuf), dwBufferLength = (uint)bytesBuf };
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
            int nc = canais, sr = taxa;
            var amostras = new short[AMOSTRAS * nc];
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
                    int n = Math.Min((int)hdr.dwBytesRecorded / (2 * nc), AMOSTRAS);   // quadros
                    if (n > 0)
                    {
                        Marshal.Copy(hdr.lpData, amostras, 0, n * nc);
                        double soma = 0;
                        for (int i = 0; i < n; i++)
                        {
                            float v = 0;
                            for (int k = 0; k < nc; k++) v += amostras[i * nc + k];   // estéreo vira mono
                            floats[i] = v / (32768f * nc);
                            soma += floats[i] * floats[i];
                        }
                        if ((DateTime.Now - ultimoLog).TotalSeconds > 3)
                        {
                            ultimoLog = DateTime.Now;
                            Registrar("nível: rms=" + Math.Sqrt(soma / n).ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture) + " (" + n + " amostras)");
                        }
                        Buffer.BlockCopy(floats, 0, bytes, 0, n * 4);
                        string b64 = Convert.ToBase64String(bytes, 0, n * 4);
                        entregar?.Invoke("window.PontuacaoKaraoke && PontuacaoKaraoke.__amostras('" + b64 + "', " + sr + ")");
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
