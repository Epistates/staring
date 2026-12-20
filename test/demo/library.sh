#!/bin/sh
# Use full histories so the activity chart covers the entire year.
set -eu
cd "$(dirname "$0")"
mkdir -p repos
for project in MCPSafari carwash cluedit compressllm gepars gravityfile localmotive osmic \
  standby taguchi taguchi-ui tauq treemd turboclaude turboedit turbomcp
do
  if [ ! -e "repos/$project" ]; then
    git clone "https://github.com/epistates/$project.git" "repos/$project"
  fi
done
