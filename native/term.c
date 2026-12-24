#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>
#include <util.h>

// Runs the user's shell in a real terminal. Keys come in on 0 and what it prints goes out on 1.
// 3 takes "columns rows" lines. 4 says "1" while a program runs in the shell, and "0" at the prompt.
static int put(int fd, const char *p, ssize_t n) {
  while (n > 0) {
    ssize_t w = write(fd, p, n);
    if (w < 0 && errno == EINTR) continue;
    if (w <= 0) return -1;
    p += w, n -= w;
  }
  return 0;
}

int main(int argc, char **argv) {
  if (argc < 4) return 64;
  struct winsize size = { .ws_col = atoi(argv[2]), .ws_row = atoi(argv[3]) };
  int tty;
  pid_t shell = forkpty(&tty, NULL, NULL, &size);
  if (shell < 0) return 71;
  if (!shell) {
    char name[256];
    const char *base = strrchr(argv[1], '/');
    snprintf(name, sizeof name, "-%s", base ? base + 1 : argv[1]);
    close(3), close(4);
    signal(SIGPIPE, SIG_DFL);
    execl(argv[1], name, (char *)NULL);
    _exit(127);
  }
  signal(SIGPIPE, SIG_IGN);
  // Never wait on a full terminal: keys queue here while the program is busy printing.
  fcntl(tty, F_SETFL, O_NONBLOCK);
  static char keys[1 << 20], buf[65536], line[64];
  size_t held = 0, lined = 0;
  int busy = -1, sized = 1;
  for (;;) {
    struct pollfd p[3] = {
      { tty, POLLIN | (held ? POLLOUT : 0), 0 },
      { held < sizeof keys ? 0 : -1, POLLIN, 0 },
      { sized ? 3 : -1, POLLIN, 0 }
    };
    if (poll(p, 3, 400) < 0 && errno != EINTR) break;
    if (p[0].revents & (POLLIN | POLLHUP | POLLERR)) {
      ssize_t n = read(tty, buf, sizeof buf);
      if (n > 0) { if (put(1, buf, n)) break; }
      else if (!n || (errno != EAGAIN && errno != EINTR)) break;
    }
    if (p[1].revents) {
      ssize_t n = read(0, keys + held, sizeof keys - held);
      if (n > 0) held += n;
      else if (!n || errno != EINTR) break;
    }
    if (held) {
      ssize_t n = write(tty, keys, held);
      if (n > 0) memmove(keys, keys + n, held -= n);
    }
    if (p[2].revents) {
      char c;
      if (read(3, &c, 1) <= 0) sized = 0;
      else if (c != '\n') { if (lined < sizeof line - 1) line[lined++] = c; }
      else {
        line[lined] = 0, lined = 0;
        int cols, rows;
        if (sscanf(line, "%d %d", &cols, &rows) == 2 && cols > 0 && rows > 0 && cols < 2000 && rows < 2000) {
          size.ws_col = cols, size.ws_row = rows;
          ioctl(tty, TIOCSWINSZ, &size);
        }
      }
    }
    pid_t front = tcgetpgrp(tty);
    int now = front > 0 && front != shell;
    if (now != busy) busy = now, put(4, busy ? "1\n" : "0\n", 2);
  }
  // The window closed or Thunder quit: everything started here goes with it.
  pid_t front = tcgetpgrp(tty);
  if (front > 0 && front != shell) killpg(front, SIGHUP);
  kill(shell, SIGHUP);
  close(tty);
  int status = 0;
  for (int i = 0; i < 20; i++) {
    if (waitpid(shell, &status, WNOHANG)) return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
    usleep(50000);
  }
  kill(shell, SIGKILL);
  return 137;
}
