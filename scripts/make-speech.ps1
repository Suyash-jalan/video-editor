$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$destination = Join-Path $PSScriptRoot '../fixtures/generated/speech.wav'
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $synth.SetOutputToWaveFile([System.IO.Path]::GetFullPath($destination))
  $synth.Speak('Welcome to this video. Um, let me start again. Welcome to this video. Today we will learn how to make a clear and useful story. First, choose your strongest opening. Then remove the repeated takes. Finally, share your finished video.')
} finally { $synth.Dispose() }
