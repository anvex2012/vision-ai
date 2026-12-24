// Created by anvex2012
#include <libproc.h>
#include <sys/event.h>
#include <sys/sysctl.h>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mach/mach_time.h>
#include <unordered_map>
#include "signals.hpp"

static std::optional<proc_bsdinfo> info(int pid) {
  proc_bsdinfo b{};
  if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &b, sizeof b) != static_cast<int>(sizeof b) || b.pbi_status == SZOMB) return std::nullopt;
  return b;
}
std::optional<Row> processRow(int pid) {
  auto b = info(pid);
  if (!b) return std::nullopt;
  Row r;
  r.pid = pid; r.ppid = static_cast<int>(b->pbi_ppid); r.started = b->pbi_start_tvsec * 1000000ULL + b->pbi_start_tvusec;
  return r;
}
std::vector<Row> processTable() {
  std::vector<pid_t> pids(static_cast<size_t>(proc_listallpids(nullptr, 0)) + 256);
  int n = proc_listallpids(pids.data(), static_cast<int>(pids.size() * sizeof(pid_t)));
  std::vector<Row> rows;
  for (int i = 0; i < n; i++) if (auto r = processRow(pids[i])) rows.push_back(*r);
  return rows;
}
static std::vector<std::string> arguments(int pid) {
  int mib[] = {CTL_KERN, KERN_PROCARGS2, pid};
  size_t size = 0;
  if (sysctl(mib, 3, nullptr, &size, nullptr, 0) != 0 || size < sizeof(int)) return {};
  std::vector<char> buf(size);
  if (sysctl(mib, 3, buf.data(), &size, nullptr, 0) != 0 || size < sizeof(int)) return {};
  int argc = 0;
  std::memcpy(&argc, buf.data(), sizeof argc);
  const char *p = buf.data() + sizeof argc, *end = buf.data() + size;
  while (p < end && *p) p++;   // percorso dell'eseguibile
  while (p < end && !*p) p++;  // riempimento
  std::vector<std::string> out;
  size_t total = 0;
  for (int i = 0; i < argc && p < end && total < 4000; i++) {  // solo gli argomenti, mai l'ambiente
    size_t n = strnlen(p, static_cast<size_t>(end - p));
    out.emplace_back(p, n); total += n; p += n + 1;
  }
  return out;
}
std::optional<Proc> describe(const Row &row) {
  Proc p;
  static_cast<Row &>(p) = row;
  p.epoch = static_cast<double>(row.started / 1000000ULL);
  char path[PROC_PIDPATHINFO_MAXSIZE];
  if (proc_pidpath(row.pid, path, sizeof path) > 0) p.exe = path;
  proc_taskinfo t{};
  if (proc_pidinfo(row.pid, PROC_PIDTASKINFO, 0, &t, sizeof t) == static_cast<int>(sizeof t)) {
    static const mach_timebase_info_data_t base = [] { mach_timebase_info_data_t b; mach_timebase_info(&b); return b; }();
    p.memory = t.pti_resident_size; p.cpuMs = (t.pti_total_user + t.pti_total_system) * base.numer / base.denom / 1000000ULL;
  }
  proc_vnodepathinfo v{};
  if (proc_pidinfo(row.pid, PROC_PIDVNODEPATHINFO, 0, &v, sizeof v) == static_cast<int>(sizeof v)) p.cwd = v.pvi_cdir.vip_path;
  p.argv = arguments(row.pid);
  return p;
}

// kqueue avvisa nell'istante in cui un processo ne crea un altro, cambia programma o termina.
namespace {
class Watcher {
 public:
  explicit Watcher(int excluded) : excluded_(excluded), kq_(kqueue()) {}
  int run() {
    if (kq_ < 0) { std::perror("kqueue"); return 1; }
    struct kevent in;
    EV_SET(&in, STDIN_FILENO, EVFILT_READ, EV_ADD, 0, 0, nullptr);
    kevent(kq_, &in, 1, nullptr, 0, nullptr);
    struct kevent ev[64];
    for (;;) {
      int n = kevent(kq_, nullptr, 0, ev, 64, nullptr);
      if (n < 0) { if (errno == EINTR) continue; return 1; }
      for (int i = 0; i < n; i++) {
        if (ev[i].filter == EVFILT_READ) { if (!commands()) return 0; }
        else process(static_cast<int>(ev[i].ident), ev[i].fflags);
      }
      std::fflush(stdout);
    }
  }

 private:
  static std::vector<pid_t> children(int pid) {
    std::vector<pid_t> v(256);
    for (;;) {
      int n = proc_listchildpids(pid, v.data(), static_cast<int>(v.size() * sizeof(pid_t)));
      if (n < 0) return {};
      if (static_cast<size_t>(n) < v.size()) { v.resize(static_cast<size_t>(n)); return v; }
      v.resize(v.size() * 2);
    }
  }
  bool commands() {
    char buf[4096];
    ssize_t n = read(STDIN_FILENO, buf, sizeof buf);
    if (n <= 0) return false;  // Vision AI è chiuso
    pending_.append(buf, static_cast<size_t>(n));
    for (size_t nl; (nl = pending_.find('\n')) != std::string::npos; pending_.erase(0, nl + 1))
      if (pending_[0] == '+') if (int pid = std::atoi(pending_.c_str() + 1); pid > 1) add(pid, pid);
    return true;
  }
  void add(int pid, int root) {
    if (pid == excluded_ || pid == getpid() || !known_.emplace(pid, root).second) return;
    struct kevent e;
    EV_SET(&e, pid, EVFILT_PROC, EV_ADD | EV_CLEAR, NOTE_FORK | NOTE_EXEC | NOTE_EXIT, 0, nullptr);
    if (kevent(kq_, &e, 1, nullptr, 0, nullptr) != 0) { known_.erase(pid); return; }
    for (pid_t c : children(pid)) add(c, root);
  }
  void process(int pid, uint32_t flags) {
    auto it = known_.find(pid);
    if (it == known_.end()) return;
    int root = it->second;
    if (flags & NOTE_FORK) for (pid_t c : children(pid)) add(c, root);
    if (flags & NOTE_EXEC) if (auto r = processRow(pid)) emitProcess("exec", *r, root);
    if (flags & NOTE_EXIT) { std::printf("{\"t\":\"exit\",\"pid\":%d,\"root\":%d}\n", pid, root); known_.erase(pid); }
  }
  int excluded_, kq_;
  std::string pending_;
  std::unordered_map<int, int> known_;
};
}  // namespace
int watch(int excluded) { return Watcher(excluded).run(); }
