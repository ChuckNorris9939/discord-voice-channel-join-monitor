"""Split a shell command line into its simple commands, for the guard hooks.

Best effort, not a full shell parser: it follows `cd`, looks into `bash -c`,
`$(...)` and backticks, and ignores heredoc bodies. Works on Python 3.8.
"""
import os
import re
import shlex

PWD_MARK = "@@PWD@@"
SHELLS = {"bash", "sh", "zsh", "dash"}
KEYWORDS = {"do", "then", "else", "elif", "if", "while", "until", "!", "{", "}", "(", ")"}
WRAPPERS = {"sudo", "time", "nice", "nohup", "command", "builtin", "exec", "env", "stdbuf", "timeout"}
SEPARATOR = re.compile(r"^[;&|()]+$")
REDIRECT = re.compile(r"^(&>>?|\d*>>?\|?|\d*<<?<?|\d*[<>]&)$")


class Simple:
    """One simple command: argv, the directory it runs in, files it redirects to."""

    def __init__(self, argv, cwd, writes):
        self.argv, self.cwd, self.writes = argv, cwd, writes

    @property
    def name(self):
        return os.path.basename(self.argv[0]) if self.argv else ""

    def path(self, value):
        """Absolute path of an argument, seen from the command's directory."""
        value = value.replace(PWD_MARK, self.cwd)
        return os.path.normpath(os.path.join(self.cwd, os.path.expanduser(value)))


def _strip_heredocs(text):
    # Bodies fed to a shell are commands, all others are data.
    def repl(match):
        if re.search(r"\b(bash|sh|zsh)\b[^\n|;&]*$", match.group("head")):
            return match.group("head") + "\n" + match.group("body") + "\n"
        return match.group("head") + match.group("rest") + "\n"
    return re.sub(r"(?P<head>[^\n]*)<<-?\s*(['\"]?)(?P<tag>\w+)\2(?P<rest>[^\n]*)\n"
                  r"(?P<body>.*?)\n?[ \t]*(?P=tag)(?=\n|$)", repl, text, flags=re.S)


def _tokens(text):
    lexer = shlex.shlex(text, posix=True, punctuation_chars=";&|()<>")
    lexer.whitespace_split = True
    lexer.commenters = ""
    try:
        return list(lexer)
    except ValueError:  # unbalanced quotes: fall back to a rough split
        return re.sub(r"([;&|()<>]+)", r" \1 ", text).split()


def _unwrap(argv):
    """Drop shell keywords, VAR=value prefixes and wrappers such as sudo."""
    if argv == ["env"]:
        return argv  # prints the environment
    argv = list(argv)
    while argv:
        head = argv[0]
        if head in KEYWORDS or re.match(r"^[A-Za-z_]\w*=", head):
            argv.pop(0)
        elif os.path.basename(head) in WRAPPERS:
            wrapper = os.path.basename(argv.pop(0))
            while argv and argv[0].startswith("-"):
                option = argv.pop(0)
                if option in ("-u", "-n", "-g", "-k", "-s") and argv:
                    argv.pop(0)
            if wrapper == "timeout" and argv:
                argv.pop(0)
        else:
            break
    return argv


def parse(command, cwd, depth=0):
    """Return the list of Simple commands in a command line."""
    if depth > 5:
        return []
    text = command.replace("\\\n", " ")
    text = _strip_heredocs(text)
    for spelling in ("$(pwd)", "`pwd`", "${PWD}", "$PWD"):
        text = text.replace(spelling, PWD_MARK)

    found = []
    # Command substitutions run too, also inside double quotes.
    nested = re.findall(r"\$\(([^()]*)\)", text) + re.findall(r"`([^`]*)`", text)
    for inner in nested:
        found += parse(inner, cwd, depth + 1)

    argv, writes = [], []

    def flush():
        nonlocal argv, writes, cwd
        clean = _unwrap(argv)
        if clean or writes:
            simple = Simple(clean, cwd, writes)
            found.append(simple)
            if simple.name == "cd" and len(clean) > 1:
                cwd = simple.path(clean[1])
            elif simple.name in SHELLS:
                for i, arg in enumerate(clean[1:], 1):
                    if re.match(r"^-\w*c$", arg) and i + 1 < len(clean):
                        found.extend(parse(clean[i + 1], cwd, depth + 1))
                        break
            elif simple.name == "eval":
                found.extend(parse(" ".join(clean[1:]), cwd, depth + 1))
        argv, writes = [], []

    # Newlines separate commands, except inside quotes.
    tokens = _tokens(re.sub(r"\n", " ; ", text) if not _multiline_quotes(text) else text)
    i = 0
    while i < len(tokens):
        token = tokens[i]
        if REDIRECT.match(token) and token not in ("&", "&&"):
            target = tokens[i + 1] if i + 1 < len(tokens) else ""
            if ">" in token and not (token.endswith("&") and re.match(r"^\d$|^-$", target)):
                writes.append(target)
            if argv and argv[-1].isdigit():
                argv.pop()  # the "2" of "2>"
            i += 2
            continue
        if SEPARATOR.match(token):
            flush()
        else:
            argv.append(token)
        i += 1
    flush()
    return found


def _multiline_quotes(text):
    quote = None
    for index, char in enumerate(text):
        if quote:
            if char == quote and text[index - 1] != "\\":
                quote = None
            elif char == "\n":
                return True
        elif char in "'\"":
            quote = char
    return False
