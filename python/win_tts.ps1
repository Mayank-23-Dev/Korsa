[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding  = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*'
})[0]
$asTaskBuf = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 2 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperationWithProgress*'
})[0]

$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime]

$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$synth.Options.IncludeWordBoundaryMetadata = $true
$synth.Options.PunctuationSilence = [Windows.Media.SpeechSynthesis.SpeechPunctuationSilence]::Min

function Emit-Line([hashtable]$obj) {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 6))
    [Console]::Out.Flush()
}

# List available OneCore voices for UI selector
$allVoices = @()
foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) {
    $allVoices += @{
        id = $v.Id
        name = $v.DisplayName
        lang = $v.Language
        gender = $v.Gender.ToString()
    }
}
Emit-Line @{ type = 'ready'; voices = $allVoices }

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }

    try {
        $req = $trimmed | ConvertFrom-Json
        if ($req.cmd -eq 'quit') { break }
        if ($req.cmd -eq 'speak') {
            $reqId = [string]$req.id
            $text = [string]$req.text
            $voiceName = [string]$req.voice

            if ($voiceName) {
                $matched = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
                    Where-Object { $_.DisplayName -eq $voiceName -or $_.Id -eq $voiceName } |
                    Select-Object -First 1
                if ($matched) { $synth.Voice = $matched }
            }

            $pitchVal = 1.0
            if ($req.isHeading -eq $true) { $pitchVal = 1.04 }
            $synth.Options.AudioPitch = $pitchVal

            $op = $synth.SynthesizeTextToStreamAsync($text)
            $task = $asTask.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($op))
            $stream = $task.GetAwaiter().GetResult()

            $size = [uint32]$stream.Size
            $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
            $loadOp = $reader.LoadAsync($size)
            $loadTask = $asTask.MakeGenericMethod([uint32]).Invoke($null, @($loadOp))
            [void]$loadTask.GetAwaiter().GetResult()

            $bytes = New-Object byte[] $size
            $reader.ReadBytes($bytes)
            $b64 = [Convert]::ToBase64String($bytes)

            $cues = @()
            if ($stream.TimedMetadataTracks.Count -gt 0) {
                $track = $stream.TimedMetadataTracks[0]
                foreach ($cue in $track.Cues) {
                    $cues += @{
                        startMs = [Math]::Round($cue.StartTime.TotalMilliseconds, 1)
                        text = [string]$cue.Text
                    }
                }
            }

            $reader.Dispose()
            $stream.Dispose()
            Emit-Line @{ type = 'audio'; id = $reqId; ok = $true; wavBase64 = $b64; cues = $cues }
        }
    } catch {
        $errId = if ($req -and $req.id) { [string]$req.id } else { '' }
        Emit-Line @{ type = 'audio'; id = $errId; ok = $false; error = $_.Exception.Message }
    }
}

$synth.Dispose()
