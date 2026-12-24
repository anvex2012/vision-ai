# Created by anvex2012
"""Legge il codice Python senza eseguirlo e dice cosa può cancellare o lanciare.

Riceve da stdin {"path": ...} oppure {"code": ..., "cwd": ...} e stampa JSON. Segue i moduli
locali importati dallo script. Compatibile con Python 3.9.
"""
import ast
import json
import os
import sys

DELETES = {
    "os.remove", "os.unlink", "os.rmdir", "os.removedirs", "shutil.rmtree", "send2trash.send2trash",
    "pathlib.Path.unlink", "pathlib.Path.rmdir",
}
RUNS = {"os.system", "os.popen", "subprocess.run", "subprocess.call", "subprocess.check_call",
        "subprocess.check_output", "subprocess.Popen", "subprocess.getoutput", "subprocess.getstatusoutput"}
HIDDEN = {"eval", "exec", "compile", "__import__", "importlib.import_module", "marshal.loads"}
KILLS = {"os.kill", "os.killpg"}
MAX_FILES, MAX_BYTES = 25, 1_000_000


class Scan(ast.NodeVisitor):
    def __init__(self, name, result):
        self.name, self.result, self.alias, self.modules = name, result, {}, []

    def visit_Import(self, node):
        for a in node.names:
            self.alias[a.asname or a.name.split(".")[0]] = a.name if a.asname else a.name.split(".")[0]
            self.modules.append((a.name, 0))

    def visit_ImportFrom(self, node):
        for a in node.names:
            self.alias[a.asname or a.name] = f"{node.module or ''}.{a.name}".strip(".")
            self.modules.append((f"{node.module or ''}.{a.name}".strip("."), node.level))
        self.modules.append((node.module or "", node.level))

    def dotted(self, node):
        if isinstance(node, ast.Name):
            return self.alias.get(node.id, node.id)
        if isinstance(node, ast.Attribute):
            left = self.dotted(node.value)
            return f"{left}.{node.attr}" if left else None
        return None

    def add(self, key, value, node):
        item = {"what": value, "file": self.name, "line": node.lineno}
        if len(self.result[key]) < 100:
            self.result[key].append(item)

    def visit_Assign(self, node):
        # rm = os.remove; rm(x)
        name = self.dotted(node.value)
        if name in DELETES | RUNS | HIDDEN | KILLS:
            for t in node.targets:
                if isinstance(t, ast.Name):
                    self.alias[t.id] = name
        self.generic_visit(node)

    def visit_Call(self, node):
        name = self.dotted(node.func)
        first = node.args[0] if node.args else None
        method = node.func.attr if isinstance(node.func, ast.Attribute) else None
        if name in DELETES or (method in {"unlink", "rmdir", "rmtree"} and name not in DELETES):
            self.add("deletes", literal(first) or name or method, node)
        elif name in RUNS:
            text = literal(first)
            if text:
                self.add("commands", text, node)
            else:
                self.add("hidden", f"{name} con comando calcolato", node)
        elif name in HIDDEN and not (name == "compile" and method):
            self.add("hidden", name, node)
        elif name in KILLS:
            self.add("kills", name, node)
        elif name == "getattr" and len(node.args) > 1 and self.dotted(first) in {"os", "shutil", "subprocess"}:
            self.add("hidden", "getattr su un modulo di sistema", node)
        self.generic_visit(node)

    def visit_Constant(self, node):
        if isinstance(node.value, str) and 3 < len(node.value) < 300 and len(self.result["strings"]) < 400:
            self.result["strings"].append(node.value)


def literal(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, (ast.List, ast.Tuple)) and node.elts:
        parts = [literal(e) for e in node.elts]
        if parts[0]:
            return " ".join("$?" if p is None else "'" + p.replace("'", "'\\''") + "'" for p in parts)
    if isinstance(node, ast.JoinedStr):
        return "".join(v.value if isinstance(v, ast.Constant) else "$?" for v in node.values)
    return None


def local_module(name, level, folder):
    for _ in range(max(level - 1, 0)):
        folder = os.path.dirname(folder)
    base = os.path.join(folder, *name.split(".")) if name else folder
    return next((p for p in (base + ".py", os.path.join(base, "__init__.py")) if os.path.isfile(p)), None)


def main():
    request = json.load(sys.stdin)
    result = {"deletes": [], "commands": [], "hidden": [], "kills": [], "strings": [], "errors": []}
    code, path = request.get("code"), request.get("path")
    queue = [(path or "codice inline", code, os.path.dirname(path) if path else request.get("cwd", "/"))]
    seen = {path}
    while queue and len(seen) <= MAX_FILES:
        name, source, folder = queue.pop(0)
        try:
            if source is None:
                if os.path.getsize(name) > MAX_BYTES:
                    raise ValueError("file troppo grande")
                with open(name, "rb") as f:
                    source = f.read()
            scan = Scan(name, result)
            scan.visit(ast.parse(source))
        except (OSError, SyntaxError, ValueError, RecursionError) as e:
            result["errors"].append(f"{name}: {type(e).__name__}")
            continue
        for module, level in scan.modules:
            found = local_module(module, level, folder)
            if found and found not in seen:
                seen.add(found)
                queue.append((found, None, os.path.dirname(found)))
    json.dump(result, sys.stdout)


main()
