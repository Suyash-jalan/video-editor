"""ML status process; actual ASR runs in isolated media-worker subprocesses."""
import json
import signal
import threading

stop = threading.Event()


def shutdown(_signal, _frame):
    stop.set()


for shutdown_signal in (signal.SIGINT, signal.SIGTERM):
    signal.signal(shutdown_signal, shutdown)
print(json.dumps({"service": "worker-ml", "mode": "subprocess-asr", "message": "Media workers launch isolated Python ASR jobs; this process reports status only"}), flush=True)
# TODO(phase-7): Move subprocess ASR to an independently distributed Python consumer.
stop.wait()
