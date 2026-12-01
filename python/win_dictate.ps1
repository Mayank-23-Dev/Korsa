[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$csharpSource = @'
using System;
using System.IO;
using System.Speech.Recognition;
using System.Text;
using System.Web.Script.Serialization;

public static class WinDictationRunner
{
    private static readonly object OutLock = new object();
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    private static void Emit(object payload)
    {
        string line = Json.Serialize(payload);
        lock (OutLock)
        {
            Console.Out.WriteLine(line);
            Console.Out.Flush();
        }
    }

    public static int Run()
    {
        SpeechRecognitionEngine engine = null;
        try
        {
            try
            {
                engine = new SpeechRecognitionEngine();
            }
            catch
            {
                var installed = SpeechRecognitionEngine.InstalledRecognizers();
                if (installed.Count == 0)
                {
                    Emit(new { type = "error", error = "No Windows Speech Recognizer is installed." });
                    return 1;
                }
                engine = new SpeechRecognitionEngine(installed[0].Culture);
            }

            engine.LoadGrammar(new DictationGrammar());
            engine.SetInputToDefaultAudioDevice();
            engine.InitialSilenceTimeout = TimeSpan.Zero;
            engine.BabbleTimeout = TimeSpan.Zero;
            engine.EndSilenceTimeout = TimeSpan.FromMilliseconds(320);
            engine.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(450);

            int lastLevelTick = Environment.TickCount;

            engine.AudioLevelUpdated += (s, e) =>
            {
                int now = Environment.TickCount;
                if (unchecked(now - lastLevelTick) >= 250)
                {
                    lastLevelTick = now;
                    Emit(new { type = "level", level = e.AudioLevel });
                }
            };

            engine.SpeechHypothesized += (s, e) =>
            {
                if (e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text))
                {
                    Emit(new { type = "interim", text = e.Result.Text.Trim() });
                }
            };

            engine.SpeechRecognized += (s, e) =>
            {
                if (e.Result != null && !string.IsNullOrWhiteSpace(e.Result.Text))
                {
                    Emit(new { type = "final", text = e.Result.Text.Trim(), confidence = e.Result.Confidence });
                }
            };

            engine.RecognizeCompleted += (s, e) =>
            {
                if (e.Error != null)
                {
                    Emit(new { type = "error", error = e.Error.Message });
                }
            };

            engine.RecognizeAsync(RecognizeMode.Multiple);
            Emit(new { type = "ready", recognizer = engine.RecognizerInfo != null ? engine.RecognizerInfo.Name : "Windows Speech" });

            while (true)
            {
                string line = Console.In.ReadLine();
                if (line == null || line.Trim().Equals("STOP", StringComparison.OrdinalIgnoreCase))
                {
                    break;
                }
            }
            return 0;
        }
        catch (Exception ex)
        {
            Emit(new { type = "error", error = ex.Message });
            return 1;
        }
        finally
        {
            if (engine != null)
            {
                try { engine.RecognizeAsyncCancel(); } catch { }
                try { engine.Dispose(); } catch { }
            }
        }
    }
}
'@

Add-Type -TypeDefinition $csharpSource -ReferencedAssemblies @('System.Speech', 'System.Web.Extensions') -Language CSharp
$code = [WinDictationRunner]::Run()
exit $code
