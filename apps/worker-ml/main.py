"""Foundation ML process. Does not claim to process analysis jobs."""
import json
import signal
import threading

stop = threading.Event()


def shutdown(_signal, _frame):
    stop.set()


for shutdown_signal in (signal.SIGINT, signal.SIGTERM):
    signal.signal(shutdown_signal, shutdown)
print(json.dumps({"service": "worker-ml", "mode": "foundation", "message": "Process started; ML processors not registered (phase 2)"}), flush=True)
# TODO(phase-7): Move subprocess ASR to an independently distributed Python consumer.
stop.wait()
