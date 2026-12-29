"""Validate supported OOXML packages without extracting untrusted archive paths."""
from io import BytesIO
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

MAX_EXPANDED_BYTES = 128 * 1024 * 1024
MAX_ENTRIES = 4096
PART_TYPES = {
    "word/document.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
    "xl/workbook.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
}


def valid_office(data: bytes, part: str) -> bool:
    try:
        with ZipFile(BytesIO(data)) as archive:
            entries = archive.infolist()
            names = [entry.filename for entry in entries]
            if (len(entries) > MAX_ENTRIES or len(set(names)) != len(names)
                    or sum(entry.file_size for entry in entries) > MAX_EXPANDED_BYTES
                    or not {"[Content_Types].xml", part}.issubset(names)):
                return False
            for name in names:
                lower = name.lower()
                if ("\\" in name or name.startswith("/") or ".." in name.split("/")
                        or any(token in lower for token in ("vbaproject", "/embeddings/", "activex"))):
                    return False
            for name in names:
                if name != "[Content_Types].xml" and not name.endswith(".rels"):
                    continue
                xml = archive.read(name)
                if b"<!DOCTYPE" in xml.upper() or b"<!ENTITY" in xml.upper():
                    return False
                root = ElementTree.fromstring(xml)
                if name == "[Content_Types].xml":
                    if not any(node.get("PartName") == "/" + part and node.get("ContentType") == PART_TYPES[part]
                               for node in root):
                        return False
                elif any(node.get("TargetMode", "").lower() == "external" for node in root):
                    return False
            return True
    except (BadZipFile, ValueError, KeyError, RuntimeError, ElementTree.ParseError, OSError):
        return False
