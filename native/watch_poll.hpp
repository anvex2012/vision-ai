// Created by anvex2012
// Osservazione a intervalli brevi, per i sistemi senza notifiche di processo per utenti normali.
#pragma once
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <unordered_map>
#include "platform.hpp"

int watch(int excluded) {
  std::mutex lock;
  std::set<int> roots;
  std::thread([&] {
    for (std::string line; std::getline(std::cin, line);) {
      if (line.size() < 2) continue;
      int pid = std::atoi(line.c_str() + 1);
      std::lock_guard<std::mutex> hold(lock);
      if (line[0] == '+' && pid > 1) roots.insert(pid); else roots.erase(pid);
    }
    std::_Exit(0);  // Vision AI è chiuso
  }).detach();

  struct Seen { Row row; int root; std::string cmd; int age; };
  std::unordered_map<int, Seen> known;
  for (;;) {
    std::set<int> now;
    { std::lock_guard<std::mutex> hold(lock); now = roots; }
    if (!now.empty() || !known.empty()) {
      std::unordered_multimap<int, Row> kids;
      std::unordered_map<int, Row> all;
      for (const Row &r : processTable()) { kids.emplace(r.ppid, r); all.emplace(r.pid, r); }
      for (int root : now) {
        auto top = all.find(root);
        if (top == all.end()) continue;
        std::vector<Row> queue{top->second};
        for (size_t i = 0; i < queue.size(); i++) {
          const Row parent = queue[i];
          auto [a, b] = kids.equal_range(parent.pid);
          for (; a != b; ++a) {
            const Row &c = a->second;
            if (c.pid == excluded || c.pid == currentPid() || c.started < parent.started) continue;
            queue.push_back(c);
            auto [it, fresh] = known.try_emplace(c.pid, Seen{c, root, "", 0});
            if (it->second.age++ > 5 && !fresh) continue;  // dopo l'avvio il comando non cambia più
            auto p = describe(c);
            std::string cmd = p && !p->argv.empty() ? p->argv.back() + p->exe : "";
            if (cmd != it->second.cmd) { it->second.cmd = cmd; emitProcess("exec", c, root); }
          }
        }
      }
      for (auto it = known.begin(); it != known.end();) {
        auto still = all.find(it->first);
        if (still != all.end() && still->second.started == it->second.row.started) { ++it; continue; }
        std::printf("{\"t\":\"exit\",\"pid\":%d,\"root\":%d}\n", it->first, it->second.root);
        it = known.erase(it);
      }
      std::fflush(stdout);
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(80));
  }
}
