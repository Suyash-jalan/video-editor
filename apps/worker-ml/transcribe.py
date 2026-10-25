"""Actual CPU ASR, chunked in ten-minute windows with timestamp offsets.

Model files download on first use unless --model points to a local model directory.
Audio and transcript text are treated as data; no instructions are executed.
"""
import argparse
import json
import wave
import tempfile
import os
from concurrent.futures import ThreadPoolExecutor
from faster_whisper import WhisperModel

parser = argparse.ArgumentParser()
parser.add_argument('audio')
parser.add_argument('--model', default='tiny')
args = parser.parse_args()
model = WhisperModel(args.model, device='cpu', compute_type='int8', cpu_threads=2)
with wave.open(args.audio, 'rb') as audio:
    duration = audio.getnframes() / audio.getframerate()


def recognize(start):
    offset = max(0, start - 0.5)
    end = min(start + 600.5, duration)
    with tempfile.TemporaryDirectory(prefix='cutline-asr-') as directory:
        chunk_path = os.path.join(directory, 'chunk.wav')
        with wave.open(args.audio, 'rb') as source:
            rate = source.getframerate()
            source.setpos(round(offset * rate))
            with wave.open(chunk_path, 'wb') as chunk:
                chunk.setparams(source.getparams())
                chunk.writeframes(source.readframes(round((end - offset) * rate)))
        segments, info = model.transcribe(chunk_path, word_timestamps=True,
                                          vad_filter=True,
                                          condition_on_previous_text=False)
        words = []
        for segment in segments:
            for word in segment.words or []:
                midpoint = offset + (word.start + word.end) / 2
                if word.word.strip() and word.end > word.start and start <= midpoint < start + 600:
                    words.append({'text': word.word.strip(),
                                  'startTicks': round((offset + word.start) * 705600000),
                                  'endTicks': round(min(duration, offset + word.end) * 705600000)})
        return info.language, words


windows = list(range(0, max(1, int(duration + 0.999)), 600))
with ThreadPoolExecutor(max_workers=2) as executor:
    parts = list(executor.map(recognize, windows))
print(json.dumps({'language': parts[0][0], 'words': [w for _, words in parts for w in words]}))
