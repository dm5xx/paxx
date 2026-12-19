// Paxx serial helper for Windows. Owns one COM port through .NET SerialPort (DTR/RTS low, no handshake)
// and bridges it over stdin/stdout with a tiny line protocol:
//   helper -> host:  OPENED | RX <hex> | ERR <message> | CLOSED
//   host -> helper:  TX <hex> | DTR 0|1 | RTS 0|1 | Q
// Reason: the Node `serialport` addon's read path delivers FTDI replies late and in pieces on Windows
// (see .claude/context/gotchas), .NET SerialPort reads them cleanly (measured 35-110 ms).
// Build: tools\serial-helper\build.cmd (csc.exe of the .NET Framework 4.x, present on every Windows 10/11).
using System;
using System.Globalization;
using System.IO;
using System.IO.Ports;
using System.Text;
using System.Threading;

namespace PaxxSerialHelper
{
    static class Program
    {
        private static readonly object OutLock = new object();
        private static Stream stdout;
        private static volatile bool closing;

        private static void SendLine(string line)
        {
            byte[] bytes = Encoding.ASCII.GetBytes(line + "\n");
            lock (OutLock)
            {
                try { stdout.Write(bytes, 0, bytes.Length); stdout.Flush(); } catch { }
            }
        }

        private static string Clean(string text)
        {
            return (text ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        }

        private static byte[] ParseHex(string hex)
        {
            hex = hex.Trim();
            byte[] bytes = new byte[hex.Length / 2];
            for (int i = 0; i < bytes.Length; i++)
            {
                bytes[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
            }
            return bytes;
        }

        private static string ToHex(byte[] buffer, int count)
        {
            StringBuilder sb = new StringBuilder(count * 2);
            for (int i = 0; i < count; i++) sb.Append(buffer[i].ToString("x2"));
            return sb.ToString();
        }

        static int Main(string[] args)
        {
            string portName = null;
            int baud = 115200;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--port" && i + 1 < args.Length) portName = args[++i];
                else if (args[i] == "--baud" && i + 1 < args.Length) baud = int.Parse(args[++i], CultureInfo.InvariantCulture);
            }
            stdout = Console.OpenStandardOutput();
            if (portName == null)
            {
                SendLine("ERR missing --port");
                return 2;
            }

            SerialPort port = new SerialPort(portName, baud, Parity.None, 8, StopBits.One);
            port.Handshake = Handshake.None;
            port.DtrEnable = false; // remote-on control lines of the SPE: keep them low
            port.RtsEnable = false;
            port.WriteTimeout = 1000;
            port.ReadTimeout = 100;
            try
            {
                port.Open();
            }
            catch (Exception e)
            {
                SendLine("ERR " + Clean(e.Message));
                return 2;
            }
            SendLine("OPENED");

            // Poll BytesToRead and read everything that is there (same pattern as tools/probe/spe-probe.ps1,
            // which receives the 2K-FA replies cleanly; a blocking Read() lost bytes on this FTDI port).
            Thread reader = new Thread(delegate()
            {
                byte[] buf = new byte[4096];
                while (true)
                {
                    try
                    {
                        int available = port.BytesToRead;
                        if (available > 0)
                        {
                            int n = port.Read(buf, 0, Math.Min(available, buf.Length));
                            if (n > 0) SendLine("RX " + ToHex(buf, n));
                        }
                        else
                        {
                            Thread.Sleep(2);
                        }
                    }
                    catch (TimeoutException)
                    {
                        // ReadTimeout passed after BytesToRead said data was there: poll again
                    }
                    catch (Exception e)
                    {
                        if (!closing) SendLine("ERR read " + Clean(e.Message));
                        break;
                    }
                }
                SendLine("CLOSED");
                Environment.Exit(0);
            });
            reader.IsBackground = true;
            reader.Start();

            StreamReader input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
            string line;
            while ((line = input.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;
                if (line == "Q") break;
                try
                {
                    if (line.StartsWith("TX "))
                    {
                        byte[] bytes = ParseHex(line.Substring(3));
                        port.Write(bytes, 0, bytes.Length);
                    }
                    else if (line.StartsWith("DTR "))
                    {
                        port.DtrEnable = line.EndsWith("1");
                    }
                    else if (line.StartsWith("RTS "))
                    {
                        port.RtsEnable = line.EndsWith("1");
                    }
                }
                catch (Exception e)
                {
                    SendLine("ERR " + Clean(e.Message));
                }
            }
            closing = true;
            try { port.Close(); } catch { }
            SendLine("CLOSED");
            return 0;
        }
    }
}
