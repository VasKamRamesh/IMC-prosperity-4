import os
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import quote


class HTTPRequestHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        self.server.shutdown_flag = True
        return super().do_GET()

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        return super().end_headers()

    def log_message(self, format: str, *args: Any) -> None:
        return


class CustomHTTPServer(HTTPServer):
    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.shutdown_flag = False


class Visualizer(object):
    def open(self, output_file: Path):
        http_handler = partial(HTTPRequestHandler, directory=str(output_file.parent))
        http_server = CustomHTTPServer(("localhost", 0), http_handler)
        log_url = f"http://localhost:{http_server.server_port}/{output_file.name}"
        visualizer_base_url = os.environ.get(
            "IMC_VISUALIZER_URL",
            "http://localhost:5173/imc-prosperity-4-visualizer/",
        )

        separator = "&" if "?" in visualizer_base_url else "?"
        webbrowser.open(
            f"{visualizer_base_url}{separator}open={quote(log_url, safe=':/')}"
        )
        while not http_server.shutdown_flag:
            http_server.handle_request()
