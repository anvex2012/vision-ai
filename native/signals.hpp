// Created by anvex2012
// Segnali POSIX inviati dalla routine in Assembly.
#pragma once
#include <signal.h>
#include <sys/types.h>
#include <unistd.h>
#include "platform.hpp"

extern "C" size_t vision_signal_batch(const pid_t *pids, size_t count, int signal);

inline void sendAll(const std::vector<int> &p, int sig) { vision_signal_batch(p.data(), p.size(), sig); }
void suspendAll(const std::vector<int> &p) { sendAll(p, SIGSTOP); }
void resumeAll(const std::vector<int> &p) { sendAll(p, SIGCONT); }
void askToQuit(const std::vector<int> &p) { sendAll(p, SIGTERM); sendAll(p, SIGCONT); }  // il tempo di salvare e uscire
void forceQuit(const std::vector<int> &p) { sendAll(p, SIGKILL); }
int currentPid() { return getpid(); }
