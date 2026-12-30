from types import SimpleNamespace

from app import file_scanner


def test_scanner_requires_configuration_in_production():
    settings = SimpleNamespace(clamd_host="", app_env="production")
    assert file_scanner.scan_file(b"test", settings) == "unavailable"
    settings.app_env = "development"
    assert file_scanner.scan_file(b"test", settings) == "skipped"


def test_scanner_protocol_and_failure(monkeypatch):
    class Connection:
        def __init__(self, response):
            self.response, self.sent = response, []
        def __enter__(self): return self
        def __exit__(self, *_): pass
        def settimeout(self, _): pass
        def sendall(self, data): self.sent.append(data)
        def recv(self, _): return self.response

    settings = SimpleNamespace(clamd_host="scanner", clamd_port=3310, clamd_timeout_seconds=2)
    for response, expected in ((b"stream: OK\0", "clean"), (b"stream: Test FOUND\0", "infected"),
                               (b"stream: ERROR\0", "unavailable")):
        connection = Connection(response)
        monkeypatch.setattr(file_scanner.socket, "create_connection", lambda *_: connection)
        assert file_scanner.scan_file(b"abc", settings) == expected
        assert connection.sent == [b"zINSTREAM\0", b"\0\0\0\x03abc", b"\0\0\0\0"]
