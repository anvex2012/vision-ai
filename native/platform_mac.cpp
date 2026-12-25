// Created by anvex2012
#include <arpa/inet.h>
#include <libproc.h>
#include <sys/event.h>
#include <sys/sysctl.h>
#include <sys/wait.h>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mach/mach_time.h>
#include <set>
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
  p.epoch = static_cast<double>(row.started) / 1e6;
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
  if (auto b = info(row.pid)) p.tty = b->pbi_flags & PROC_FLAG_CONTROLT ? 1 : 0;
  return p;
}

// Server remoti a cui un processo è collegato o sta cercando di collegarsi, senza quelli su questo computer.
static std::set<std::pair<std::string, int>> remotes(int pid) {
  std::set<std::pair<std::string, int>> out;
  int size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, nullptr, 0);
  if (size <= 0) return out;
  std::vector<proc_fdinfo> fds(static_cast<size_t>(size) / sizeof(proc_fdinfo) + 16);
  size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, fds.data(), static_cast<int>(fds.size() * sizeof(proc_fdinfo)));
  if (size <= 0) return out;
  fds.resize(static_cast<size_t>(size) / sizeof(proc_fdinfo));
  for (const auto &f : fds) {
    if (f.proc_fdtype != PROX_FDTYPE_SOCKET) continue;
    socket_fdinfo s{};
    if (proc_pidfdinfo(pid, f.proc_fd, PROC_PIDFDSOCKETINFO, &s, sizeof s) != static_cast<int>(sizeof s)) continue;
    const in_sockinfo *in = s.psi.soi_kind == SOCKINFO_TCP ? &s.psi.soi_proto.pri_tcp.tcpsi_ini : s.psi.soi_kind == SOCKINFO_IN ? &s.psi.soi_proto.pri_in : nullptr;
    int port = in ? ntohs(static_cast<uint16_t>(in->insi_fport)) : 0;
    if (!port) continue;
    char ip[INET6_ADDRSTRLEN] = "";
    if (in->insi_vflag & INI_IPV4) {
      const in_addr &a = in->insi_faddr.ina_46.i46a_addr4;
      if (ntohl(a.s_addr) >> 24 == 127 || !a.s_addr) continue;
      inet_ntop(AF_INET, &a, ip, sizeof ip);
    } else {
      const in6_addr &a = in->insi_faddr.ina_6;
      if (IN6_IS_ADDR_LOOPBACK(&a) || IN6_IS_ADDR_UNSPECIFIED(&a)) continue;
      inet_ntop(AF_INET6, &a, ip, sizeof ip);
    }
    out.emplace(ip, port);
  }
  return out;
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
    const timespec tick{0, 150000000};  // le connessioni non hanno avvisi: si controllano ogni 150 ms
    for (;;) {
      int n = kevent(kq_, nullptr, 0, ev, 64, known_.empty() ? nullptr : &tick);
      if (n < 0) { if (errno == EINTR) continue; return 1; }
      for (int i = 0; i < n; i++) {
        if (ev[i].filter == EVFILT_READ) { if (!commands()) return 0; }
        else process(static_cast<int>(ev[i].ident), ev[i].fflags, static_cast<int>(ev[i].data));
      }
      connections();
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
      if (pending_[0] == '+') if (int pid = std::atoi(pending_.c_str() + 1); pid > 1) follow(pid, pid);
    return true;
  }
  // Un'IA aperta da un terminale già seguito diventa una radice propria, con tutto ciò che ha avviato.
  void follow(int pid, int root) {
    auto it = known_.find(pid);
    if (it == known_.end()) { add(pid, root, "here"); return; }
    if (it->second == root || (pid != root && it->second == pid)) return;
    it->second = root;
    for (pid_t c : children(pid)) follow(c, root);
  }
  // Chi usa posix_spawn fa nascere il figlio con il programma già avviato: NOTE_EXEC non arriva mai
  // e l'avvio va segnalato qui. Se arrivano entrambi, l'app riconosce che è lo stesso processo.
  void add(int pid, int root, const char *type) {
    if (pid == excluded_ || pid == getpid() || !known_.emplace(pid, root).second) return;
    struct kevent e;
    EV_SET(&e, pid, EVFILT_PROC, EV_ADD | EV_CLEAR, NOTE_FORK | NOTE_EXEC | NOTE_EXIT | NOTE_EXITSTATUS, 0, nullptr);
    if (kevent(kq_, &e, 1, nullptr, 0, nullptr) != 0) {  // il codice di uscita può non essere permesso
      EV_SET(&e, pid, EVFILT_PROC, EV_ADD | EV_CLEAR, NOTE_FORK | NOTE_EXEC | NOTE_EXIT, 0, nullptr);
      if (kevent(kq_, &e, 1, nullptr, 0, nullptr) != 0) { known_.erase(pid); return; }
    }
    if (pid != root) if (auto b = info(pid); b && b->pbi_flags & PROC_FLAG_EXEC) if (auto r = processRow(pid)) emitProcess(type, *r, root);
    for (pid_t c : children(pid)) add(c, root, type);
  }
  void process(int pid, uint32_t flags, int status) {
    auto it = known_.find(pid);
    if (it == known_.end()) return;
    int root = it->second;
    if (flags & NOTE_FORK) for (pid_t c : children(pid)) add(c, root, "exec");
    if (flags & NOTE_EXEC) if (auto r = processRow(pid)) emitProcess("exec", *r, root);
    if (flags & NOTE_EXIT) {
      std::printf("{\"t\":\"exit\",\"pid\":%d,\"root\":%d", pid, root);
      if (flags & NOTE_EXITSTATUS) std::printf(WIFSIGNALED(status) ? ",\"signal\":%d" : ",\"code\":%d", WIFSIGNALED(status) ? WTERMSIG(status) : WEXITSTATUS(status));
      std::puts("}"); known_.erase(pid); open_.erase(pid); }
  }
  void connections() {
    timespec t{};
    clock_gettime(CLOCK_MONOTONIC, &t);
    int64_t now = t.tv_sec * 1000LL + t.tv_nsec / 1000000;
    if (now - last_ < 140) return;
    last_ = now;
    for (const auto &[pid, root] : known_) {
      auto found = remotes(pid);
      auto &old = open_[pid];
      for (const auto &c : found) if (!old.count(c)) std::printf("{\"t\":\"net\",\"pid\":%d,\"root\":%d,\"ip\":%s,\"port\":%d}\n", pid, root, json(c.first).c_str(), c.second);
      old = std::move(found);
    }
  }
  int excluded_, kq_;
  int64_t last_ = 0;
  std::unordered_map<int, std::set<std::pair<std::string, int>>> open_;
  std::string pending_;
  std::unordered_map<int, int> known_;
};
}  // namespace
int watch(int excluded) { return Watcher(excluded).run(); }
