from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
import argparse
import os
parser=argparse.ArgumentParser(description='Serve Tile Weft locally')
parser.add_argument('--port',type=int,default=8000)
parser.add_argument('--host',default='0.0.0.0')
a=parser.parse_args()
os.chdir(Path(__file__).resolve().parent)
ThreadingHTTPServer((a.host,a.port),SimpleHTTPRequestHandler).serve_forever()
