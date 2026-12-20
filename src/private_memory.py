"""Sample memory in a dedicated harness process tree."""

import ctypes
import sys

import psutil


def resident(process: psutil.Process) -> int:
  if sys.platform != "darwin":
    return process.memory_full_info().uss
  # macOS restricts the task port used by psutil for USS. libproc exposes
  # current physical footprint through the stable RUSAGE_INFO_V0 layout
  # (sys/resource.h, 16-byte UUID then ten uint64_t fields).
  usage = (ctypes.c_uint64 * 12)()
  libproc = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
  if libproc.proc_pid_rusage(process.pid, 0, ctypes.byref(usage)) != 0:
    if not process.is_running():
      raise psutil.NoSuchProcess(process.pid)
    raise OSError(ctypes.get_errno(), "Cannot read process footprint")
  return usage[9]


def private_bytes(pid: int, browser_child: bool) -> int:
  root = psutil.Process(pid)
  if browser_child:
    # The GL JS launcher runs Playwright in Node. Exclude that driver.
    root = next(
      p
      for p in root.children()
      if "chrom" in p.name().lower() and "--type=" not in " ".join(p.cmdline())
    )
  used = resident(root)
  for child in root.children(recursive=True):
    try:
      used += resident(child)
    except psutil.NoSuchProcess:
      continue
  return used


if __name__ == "__main__":
  print(private_bytes(int(sys.argv[1]), "--browser-child" in sys.argv))
