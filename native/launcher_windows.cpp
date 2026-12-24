// Created by anvex2012
// vision-hook.exe: lanciato dagli agenti prima di ogni azione. Avvia hook.js con il motore
// JavaScript dell'app e ne restituisce l'esito. Se non ci riesce, nega (codice 2).
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>

static int refuse(const char *why) { std::fprintf(stderr, "Vision AI: %s, azione negata.\n", why); return 2; }

int wmain(int argc, wchar_t **argv) {
  wchar_t self[32768];
  DWORD n = GetModuleFileNameW(nullptr, self, 32768);
  std::wstring dir(self, n);
  for (int i = 0; i < 2; i++) dir.resize(dir.find_last_of(L'\\'));  // runtime\bin\vision-hook.exe -> runtime

  HANDLE f = CreateFileW((dir + L"\\electron").c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
  if (f == INVALID_HANDLE_VALUE) return refuse("installazione incompleta");
  char raw[16384];
  DWORD size = 0;
  ReadFile(f, raw, sizeof raw, &size, nullptr);
  CloseHandle(f);
  std::wstring exe(static_cast<size_t>(MultiByteToWideChar(CP_UTF8, 0, raw, static_cast<int>(size), nullptr, 0)), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, raw, static_cast<int>(size), exe.data(), static_cast<int>(exe.size()));

  std::wstring agent = argc > 1 ? argv[1] : L"";
  if (agent.empty() || agent.find_first_not_of(L"abcdefghijklmnopqrstuvwxyz") != std::wstring::npos) return refuse("agente non valido");
  std::wstring line = L"\"" + exe + L"\" \"" + dir + L"\\hook.js\" " + agent;
  SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", L"1");
  STARTUPINFOW si{};
  si.cb = sizeof si;
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
  si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
  si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  for (HANDLE h : {si.hStdInput, si.hStdOutput, si.hStdError}) SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
  PROCESS_INFORMATION pi{};
  if (!CreateProcessW(exe.c_str(), line.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) return refuse("motore JavaScript non trovato");
  CloseHandle(pi.hThread);
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 2;
  GetExitCodeProcess(pi.hProcess, &code);
  CloseHandle(pi.hProcess);
  return static_cast<int>(code);
}
