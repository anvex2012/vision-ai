// Created by anvex2012
// vision-core: osserva e ferma alberi di processi su macOS, Linux e Windows.
//   vision-core list                                  tabella dei processi, JSON
//   vision-core watch <pid-escluso>                   comandi "+pid" / "-pid" da stdin, eventi JSON su stdout
//   vision-core stop <pid> <avvio> <ms> <escluso>     congela, chiude e se serve forza l'intero albero
#include "platform.hpp"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <thread>
#include <unordered_map>

std::string json(const std::string &s) {
  std::string o = "\"";
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') { o += '\\'; o += static_cast<char>(c); }
    else if (c < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", c); o += b; }
    else o += static_cast<char>(c);
  }
  return o + "\"";
}

static std::string command(const Proc &p) {
#if defined(_WIN32)
  return p.argv.size() > 1 ? p.argv[1] : p.exe;
#else
  std::string o;
  for (const auto &a : p.argv) { if (!o.empty()) o += ' '; o += a; if (o.size() > 4000) break; }
  return o.empty() ? p.exe : o;
#endif
}

void emitProcess(const char *type, const Row &row, int root) {
  auto p = describe(row);
  if (!p) return;  // già terminato: non c'è più nulla da leggere
  auto arg = [&](size_t i) { return json(p->argv.size() > i ? p->argv[i] : ""); };
  std::printf("{\"t\":\"%s\",\"pid\":%d,\"ppid\":%d,\"root\":%d,\"start\":\"%llu\",\"exe\":%s,\"argv0\":%s,\"argv1\":%s,\"cwd\":%s,\"cmd\":%s}\n", type, row.pid, row.ppid, root,
              static_cast<unsigned long long>(row.started), json(p->exe).c_str(), arg(0).c_str(), arg(1).c_str(), json(p->cwd).c_str(), json(command(*p)).c_str());
}

namespace {
using Clock = std::chrono::steady_clock;
void pause(int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }

int list() {
  std::putchar('[');
  bool first = true;
  for (const Row &r : processTable()) {
    auto p = describe(r);
    if (!p) continue;
    if (p->tty >= 0) std::printf("%s{\"tty\":%s,", first ? "" : ",\n", p->tty ? "true" : "false");
    else std::printf("%s{", first ? "" : ",\n");
    std::printf("\"pid\":%d,\"ppid\":%d,\"start\":\"%llu\",\"epoch\":%.3f,\"mem\":%llu,\"cpu\":%llu,\"exe\":%s,\"argv0\":%s,\"argv1\":%s,\"cmd\":%s,\"cwd\":%s}", p->pid, p->ppid,
                static_cast<unsigned long long>(p->started), p->epoch, static_cast<unsigned long long>(p->memory), static_cast<unsigned long long>(p->cpuMs), json(p->exe).c_str(),
                json(p->argv.empty() ? "" : p->argv[0]).c_str(), json(p->argv.size() > 1 ? p->argv[1] : "").c_str(), json(command(*p)).c_str(), json(p->cwd).c_str());
    first = false;
  }
  std::puts("]");
  return 0;
}

bool alive(const Row &t) { auto now = processRow(t.pid); return now && now->started == t.started; }
std::vector<int> living(const std::vector<Row> &all) {
  std::vector<int> v;
  for (auto it = all.rbegin(); it != all.rend(); ++it) if (alive(*it)) v.push_back(it->pid);  // prima i figli
  return v;
}

// Aggiunge i discendenti non ancora presenti. Un figlio non può essere nato prima del padre:
// il controllo evita di seguire un pid riutilizzato, cosa comune su Windows.
void collect(std::vector<Row> &all, int excluded) {
  std::unordered_multimap<int, Row> kids;
  for (const Row &r : processTable()) kids.emplace(r.ppid, r);
  for (size_t i = 0; i < all.size(); i++) {
    const Row parent = all[i];
    auto [a, b] = kids.equal_range(parent.pid);
    for (; a != b; ++a) {
      const Row &c = a->second;
      if (c.pid == excluded || c.pid == currentPid() || c.pid <= 1 || c.started < parent.started) continue;
      if (std::none_of(all.begin(), all.end(), [&](const Row &t) { return t.pid == c.pid && t.started == c.started; })) all.push_back(c);
    }
  }
}
// Congela finché non compaiono più figli nuovi: un processo fermo non può generarne altri.
void freeze(std::vector<Row> &all, int excluded) {
  for (int round = 0; round < 20; round++) {
    suspendAll(living(all));
    size_t before = all.size();
    collect(all, excluded);
    if (all.size() == before) return;
  }
}

int stop(int pid, uint64_t started, int graceMs, int excluded) {
  auto root = processRow(pid);
  if (pid <= 1 || pid == excluded || pid == currentPid() || !root || root->started != started) { std::puts("{\"ok\":false,\"gone\":true}"); return 0; }
  std::vector<Row> all{*root};
  collect(all, excluded);
  freeze(all, excluded);
  auto now = living(all);
  askToQuit(now);
#if !defined(_WIN32)
  auto until = Clock::now() + std::chrono::milliseconds(graceMs);
  while (Clock::now() < until && !living(all).empty()) pause(40);
#else
  (void)graceMs;  // Windows non ha una richiesta di chiusura valida per ogni processo
#endif
  if (!living(all).empty()) {
    freeze(all, excluded);
    forceQuit(living(all));
    for (int i = 0; i < 25 && !living(all).empty(); i++) pause(40);
  }
  auto left = living(all);
  std::printf("{\"ok\":%s,\"stopped\":%zu,\"left\":[", left.empty() ? "true" : "false", all.size() - left.size());
  for (size_t i = 0; i < left.size(); i++) std::printf("%s%d", i ? "," : "", left[i]);
  std::puts("]}");
  return 0;
}
}  // namespace

int main(int argc, char **argv) {
  if (argc == 2 && !std::strcmp(argv[1], "list")) return list();
  if (argc == 3 && !std::strcmp(argv[1], "watch")) return watch(std::atoi(argv[2]));
  if (argc == 6 && !std::strcmp(argv[1], "stop")) return stop(std::atoi(argv[2]), std::strtoull(argv[3], nullptr, 10), std::clamp(std::atoi(argv[4]), 0, 10000), std::atoi(argv[5]));
  std::fputs("uso: vision-core list | watch <escluso> | stop <pid> <avvio> <ms> <escluso>\n", stderr);
  return 64;
}
