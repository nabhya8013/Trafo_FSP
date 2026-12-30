"""Scan uploads with ClamAV's INSTREAM protocol when configured."""
import socket
import struct


def scan_file(data, settings):
    if not settings.clamd_host:
        return "unavailable" if settings.app_env == "production" else "skipped"
    try:
        with socket.create_connection((settings.clamd_host, settings.clamd_port), settings.clamd_timeout_seconds) as connection:
            connection.settimeout(settings.clamd_timeout_seconds)
            connection.sendall(b"zINSTREAM\0")
            for offset in range(0, len(data), 65536):
                chunk = data[offset:offset + 65536]
                connection.sendall(struct.pack("!I", len(chunk)) + chunk)
            connection.sendall(struct.pack("!I", 0))
            response = bytearray()
            while len(response) < 4096 and b"\0" not in response:
                chunk = connection.recv(4096 - len(response))
                if not chunk:
                    break
                response.extend(chunk)
    except OSError:
        return "unavailable"
    result = bytes(response).rstrip(b"\0\r\n")
    if result.endswith(b": OK"):
        return "clean"
    if result.endswith(b" FOUND"):
        return "infected"
    return "unavailable"
