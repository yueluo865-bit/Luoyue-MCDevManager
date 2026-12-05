#include <limits.h>
#include <mach-o/dyld.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

static int parent_dir(char *path) {
  char *slash = strrchr(path, '/');
  if (!slash) return -1;
  if (slash == path) {
    path[1] = '\0';
  } else {
    *slash = '\0';
  }
  return 0;
}

int main(void) {
  char exe_path[PATH_MAX];
  char resolved[PATH_MAX];
  uint32_t size = sizeof(exe_path);

  if (_NSGetExecutablePath(exe_path, &size) != 0) return 1;
  if (!realpath(exe_path, resolved)) return 1;

  char project_dir[PATH_MAX];
  snprintf(project_dir, sizeof(project_dir), "%s", resolved);

  // launcher -> MacOS -> Contents -> .app -> project root
  for (int i = 0; i < 4; i++) {
    if (parent_dir(project_dir) != 0) return 1;
  }

  char script_path[PATH_MAX];
  snprintf(script_path, sizeof(script_path), "%s/START-Luoyue.command", project_dir);

  char *argv[] = {"/bin/zsh", script_path, NULL};
  pid_t pid = 0;
  int spawn_result = posix_spawn(&pid, "/bin/zsh", NULL, NULL, argv, environ);
  if (spawn_result != 0) return spawn_result;

  int status = 0;
  if (waitpid(pid, &status, 0) < 0) return 1;
  if (WIFEXITED(status)) return WEXITSTATUS(status);
  return 1;
}
