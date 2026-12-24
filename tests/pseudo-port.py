"""A serial port for a test: prints the name of a pseudo-terminal, then copies its bytes to stdout and from stdin."""
import os
import pty
import select
import sys
import tty

board, port = pty.openpty()
tty.setraw(port)  # stays open here, so that the page can close it and open it again
print(os.ttyname(port), file=sys.stderr, flush=True)
while True:
    for source in select.select([0, board], [], [])[0]:
        data = os.read(source, 65536)
        if not data:
            sys.exit()
        target = board if source == 0 else 1
        while data:
            data = data[os.write(target, data):]
