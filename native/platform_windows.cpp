// Created by anvex2012
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <psapi.h>
#include <tlhelp32.h>
#include <cstring>
#include "watch_poll.hpp"

namespace {
class Handle {
 public:
  explicit Handle(HANDLE h) : h_(h) {}
  ~Handle() { if (*this) CloseHandle(h_); }
  Handle(const Handle &) = delete;
  Handle &operator=(const Handle &) = delete;
  explicit operator bool() const { return h_ && h_ != INVALID_HANDLE_VALUE; }
  HANDLE get() const { return h_; }
 private:
  HANDLE h_;
};
uint64_t ticks(const FILETIME &f) { return (static_cast<uint64_t>(f.dwHighDateTime) << 32) | f.dwLowDateTime; }
std::string utf8(const wchar_t *s, int n) {
  int size = WideCharToMultiByte(CP_UTF8, 0, s, n, nullptr, 0, nullptr, nullptr);
  std::string o(static_cast<size_t>(size), '\0');
  WideCharToMultiByte(CP_UTF8, 0, s, n, o.data(), size, nullptr, nullptr);
  return o;
}
template <typename F> F ntdll(const char *name) {
  F f = nullptr;
  FARPROC p = GetProcAddress(GetModuleHandleW(L"ntdll.dll"), name);
  static_assert(sizeof f == sizeof p);
  std::memcpy(&f, &p, sizeof f);
  return f;
}
struct Times { uint64_t created = 0, cpu = 0; };
std::optional<Times> times(HANDLE h) {
  FILETIME c, e, k, u;
  DWORD code = 0;
  if (!GetProcessTimes(h, &c, &e, &k, &u) || (GetExitCodeProcess(h, &code) && code != STILL_ACTIVE)) return std::nullopt;
  return Times{ticks(c), ticks(k) + ticks(u)};
}
std::string commandLine(HANDLE h) {
  using Query = LONG(NTAPI *)(HANDLE, ULONG, PVOID, ULONG, PULONG);
  static const Query query = ntdll<Query>("NtQueryInformationProcess");
  struct Text { USHORT length, maximum; const wchar_t *buffer; };
  std::vector<unsigned char> buf(70000);
  ULONG used = 0;
  if (!query || query(h, 60 /* ProcessCommandLineInformation */, buf.data(), static_cast<ULONG>(buf.size()), &used) < 0) return {};
  Text t;
  std::memcpy(&t, buf.data(), sizeof t);
  return t.buffer ? utf8(t.buffer, t.length / 2) : std::string{};
}
void each(const std::vector<int> &pids, const char *name) {
  using Call = LONG(NTAPI *)(HANDLE);
  Call call = ntdll<Call>(name);
  for (int pid : pids) if (Handle h{OpenProcess(PROCESS_SUSPEND_RESUME, FALSE, static_cast<DWORD>(pid))}; h && call) call(h.get());
}
std::optional<Row> withParent(int pid, int ppid) {
  Handle h{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, static_cast<DWORD>(pid))};
  if (!h) return std::nullopt;
  auto t = times(h.get());
  if (!t) return std::nullopt;
  Row r;
  r.pid = pid; r.ppid = ppid; r.started = t->created;
  return r;
}
}  // namespace

std::optional<Row> processRow(int pid) { return withParent(pid, 0); }
std::vector<Row> processTable() {
  std::vector<Row> rows;
  Handle snap{CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)};
  PROCESSENTRY32W e{};
  e.dwSize = sizeof e;
  if (snap && Process32FirstW(snap.get(), &e)) do {
    if (auto r = withParent(static_cast<int>(e.th32ProcessID), static_cast<int>(e.th32ParentProcessID))) rows.push_back(*r);
  } while (Process32NextW(snap.get(), &e));
  return rows;
}
std::optional<Proc> describe(const Row &row) {
  Handle h{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, static_cast<DWORD>(row.pid))};
  if (!h) return std::nullopt;
  Proc p;
  static_cast<Row &>(p) = row;
  p.epoch = static_cast<double>(row.started / 10000000ULL) - 11644473600.0;
  if (auto t = times(h.get())) p.cpuMs = t->cpu / 10000;
  PROCESS_MEMORY_COUNTERS m{};
  if (K32GetProcessMemoryInfo(h.get(), &m, sizeof m)) p.memory = m.WorkingSetSize;
  wchar_t path[32768];
  DWORD n = 32768;
  if (QueryFullProcessImageNameW(h.get(), 0, path, &n)) p.exe = utf8(path, static_cast<int>(n));
  p.argv = {p.exe, commandLine(h.get())};
  return p;  // la cartella di lavoro non è disponibile senza leggere la memoria altrui
}
int currentPid() { return static_cast<int>(GetCurrentProcessId()); }
void suspendAll(const std::vector<int> &p) { each(p, "NtSuspendProcess"); }
void resumeAll(const std::vector<int> &p) { each(p, "NtResumeProcess"); }
void askToQuit(const std::vector<int> &) {}
void forceQuit(const std::vector<int> &pids) {
  for (int pid : pids) if (Handle h{OpenProcess(PROCESS_TERMINATE, FALSE, static_cast<DWORD>(pid))}; h) TerminateProcess(h.get(), 1);
}
