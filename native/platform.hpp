// Created by anvex2012
// Ciò che cambia tra i sistemi operativi. Ogni platform_*.cpp implementa queste funzioni.
#pragma once
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

struct Row {            // voce minima della tabella dei processi
  int pid = 0, ppid = 0;
  uint64_t started = 0;  // unità propria del sistema: con il pid identifica un processo in modo univoco
};
struct Proc : Row {
  double epoch = 0;  // avvio, secondi Unix
  uint64_t memory = 0, cpuMs = 0;
  std::string exe, cwd;
  int tty = -1;  // 1 se ha un terminale, 0 se no, -1 se non si sa
  std::vector<std::string> argv;  // su Windows: { eseguibile, riga di comando intera }
};

std::vector<Row> processTable();
std::optional<Row> processRow(int pid);  // vuoto se terminato o zombie
std::optional<Proc> describe(const Row &row);
int currentPid();

void suspendAll(const std::vector<int> &pids);
void resumeAll(const std::vector<int> &pids);
void askToQuit(const std::vector<int> &pids);  // chiusura gentile, dove esiste
void forceQuit(const std::vector<int> &pids);

std::string json(const std::string &s);
void emitProcess(const char *type, const Row &row, int root);
int watch(int excluded);
