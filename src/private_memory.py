"""Unique resident bytes in a dedicated harness process tree."""

import sys

import psutil


def private_bytes(pid: int, browser_child: bool) -> int:
  root = psutil.Process(pid)
  if browser_child:
    # The GL JS launcher runs Playwright in Node. Exclude that driver.
    root = next(
      p
      for p in root.children()
      if "chrom" in p.name().lower() and "--type=" not in " ".join(p.cmdline())
    )
  used = root.memory_full_info().uss
  for child in root.children(recursive=True):
    try:
      used += child.memory_full_info().uss
    except psutil.NoSuchProcess:
      continue
  return used


if __name__ == "__main__":
  print(private_bytes(int(sys.argv[1]), "--browser-child" in sys.argv))
