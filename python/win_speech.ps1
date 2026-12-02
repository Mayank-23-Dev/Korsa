[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding  = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Speech

function Emit-Json([hashtable]$obj) {
    $json = $obj | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

Emit-Json @{ type = 'status'; text = 'Starting Windows Voice...' }

$script:recognizer = $null
try {
    $culture = [System.Globalization.CultureInfo]::GetCultureInfo('en-US')
    $script:recognizer = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
    $grammar = New-Object System.Speech.Recognition.DictationGrammar
    $script:recognizer.LoadGrammar($grammar)
    $script:recognizer.SetInputToDefaultAudioDevice()
    $script:recognizer.InitialSilenceTimeout = [TimeSpan]::Zero
    $script:recognizer.BabbleTimeout = [TimeSpan]::Zero
    $script:recognizer.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(450)
    $script:recognizer.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(650)
} catch {
    Emit-Json @{ type = 'error'; error = ('Windows Speech unavailable: ' + $_.Exception.Message) }
    exit 1
}

$script:shouldStop = $false
$script:flushRequested = $false

$hypJob = Register-ObjectEvent -InputObject $script:recognizer -EventName SpeechHypothesized -Action {
    $txt = $EventArgs.Result.Text
    if ($txt) {
        $j = (@{ type = 'interim'; text = $txt } | ConvertTo-Json -Compress)
        [Console]::Out.WriteLine($j)
        [Console]::Out.Flush()
    }
}

$recJob = Register-ObjectEvent -InputObject $script:recognizer -EventName SpeechRecognized -Action {
    $txt = $EventArgs.Result.Text
    $conf = $EventArgs.Result.Confidence
    if ($txt -and $conf -ge 0.18) {
        $j = (@{ type = 'final'; text = $txt } | ConvertTo-Json -Compress)
        [Console]::Out.WriteLine($j)
        [Console]::Out.Flush()
    }
}

$lvlJob = Register-ObjectEvent -InputObject $script:recognizer -EventName AudioLevelUpdated -Action {
    $lvl = [int]$EventArgs.AudioLevel
    $j = (@{ type = 'level'; level = $lvl } | ConvertTo-Json -Compress)
    [Console]::Out.WriteLine($j)
    [Console]::Out.Flush()
}

$script:recognizer.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
Emit-Json @{ type = 'ready'; recognizer = 'windows-speech' }

$readTask = [Console]::In.ReadLineAsync()

try {
    while (-not $script:shouldStop) {
        # Short sleep keeps CPU near 0 while letting PowerShell dispatch .NET Speech events within ~40ms
        Start-Sleep -Milliseconds 40

        if ($readTask.IsCompleted) {
            $line = $readTask.Result
            if ($null -eq $line) {
                $script:shouldStop = $true
                break
            }
            $trimmed = $line.Trim()
            if ($trimmed) {
                try {
                    $cmdObj = $trimmed | ConvertFrom-Json
                    if ($cmdObj.cmd -eq 'flush') {
                        try { $script:recognizer.RecognizeAsyncStop() } catch {}
                        Start-Sleep -Milliseconds 120
                        $script:shouldStop = $true
                        break
                    }
                    if ($cmdObj.cmd -eq 'quit') {
                        $script:shouldStop = $true
                        break
                    }
                } catch {
                    # ignore malformed command lines
                }
            }
            $readTask = [Console]::In.ReadLineAsync()
        }
    }
} finally {
    try { $script:recognizer.RecognizeAsyncCancel() } catch {}
    Unregister-Event -SourceIdentifier $hypJob.Name -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier $recJob.Name -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier $lvlJob.Name -ErrorAction SilentlyContinue
    try { $script:recognizer.Dispose() } catch {}
}

Emit-Json @{ type = 'stopped' }
