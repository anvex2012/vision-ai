// Created by anvex2012
#include <dirent.h>
#include <limits.h>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include "signals.hpp"
#include "watch_poll.hpp"

namespace {
struct Stat { char state = 0; int ppid = 0; uint64_t ticks = 0, started = 0; long pages = 0; };
std::string slurp(const std::string &file) { std::ifstream f(file, std::ios::binary); std::ostringstream s; s << f.rdbuf(); return s.str(); }
std::optional<Stat> stat(int pid) {
  std::string s = slurp("/proc/" + std::to_string(pid) + "/stat");
  size_t close = s.rfind(')');  // il nome può contenere spazi e parentesi
  if (close == std::string::npos) return std::nullopt;
  std::istringstream in(s.substr(close + 2));
  Stat r;
  std::string field;
  for (int i = 3; i <= 24 && in >> field; i++) {
    if (i == 3) r.state = field[0];
    else if (i == 4) r.ppid = std::atoi(field.c_str());
    else if (i == 14 || i == 15) r.ticks += std::strtoull(field.c_str(), nullptr, 10);
    else if (i == 22) r.started = std::strtoull(field.c_str(), nullptr, 10);
    else if (i == 24) r.pages = std::atol(field.c_str());
  }
  return r;
}
std::string link(const std::string &file) { char b[PATH_MAX]; ssize_t n = readlink(file.c_str(), b, sizeof b); return n > 0 ? std::string(b, static_cast<size_t>(n)) : ""; }
double bootTime() {
  std::istringstream in(slurp("/proc/stat"));
  for (std::string l; std::getline(in, l);) if (l.rfind("btime ", 0) == 0) return std::atof(l.c_str() + 6);
  return 0;
}
}  // namespace

std::optional<Row> processRow(int pid) {
  auto s = stat(pid);
  if (!s || s->state == 'Z' || s->state == 'X') return std::nullopt;
  Row r;
  r.pid = pid; r.ppid = s->ppid; r.started = s->started;
  return r;
}
std::vector<Row> processTable() {
  std::vector<Row> rows;
  DIR *d = opendir("/proc");
  if (!d) return rows;
  while (dirent *e = readdir(d)) if (int pid = std::atoi(e->d_name); pid > 0) if (auto r = processRow(pid)) rows.push_back(*r);
  closedir(d);
  return rows;
}
std::optional<Proc> describe(const Row &row) {
  auto s = stat(row.pid);
  if (!s) return std::nullopt;
  static const double hz = static_cast<double>(sysconf(_SC_CLK_TCK)), boot = bootTime();
  Proc p;
  static_cast<Row &>(p) = row;
  const std::string base = "/proc/" + std::to_string(row.pid);
  p.epoch = boot + static_cast<double>(row.started) / hz;
  p.cpuMs = static_cast<uint64_t>(static_cast<double>(s->ticks) * 1000 / hz);
  p.memory = static_cast<uint64_t>(s->pages) * static_cast<uint64_t>(sysconf(_SC_PAGESIZE));
  p.exe = link(base + "/exe");
  if (const std::string gone = " (deleted)"; p.exe.size() > gone.size() && p.exe.compare(p.exe.size() - gone.size(), gone.size(), gone) == 0) p.exe.resize(p.exe.size() - gone.size());
  p.cwd = link(base + "/cwd");
  std::istringstream in(slurp(base + "/cmdline"));
  size_t total = 0;
  for (std::string a; total < 4000 && std::getline(in, a, '\0'); total += a.size()) p.argv.push_back(a);
  return p;
}
