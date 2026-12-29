#compdef boss

# boss CLI 的 zsh 补全：子命令、选项和技能分类目录。
_boss_completion() {
  local cur prev command
  local -a commands options skill_dirs profiles actions targets
  cur="${words[CURRENT]}"
  prev="${words[CURRENT - 1]}"
  command="${words[2]}"

  if (( CURRENT == 2 )); then
    if [[ "$cur" == -* ]]; then
      options=('-h:查看帮助' '--help:查看帮助')
      _describe 'boss option' options
    else
      commands=(
        'artifacts:在 Boss Web 中打开项目 Artifacts 工作区'
        'kanban:初始化并在 Boss Web 中打开产品交付看板'
        'code:启动或停止网页代码编辑器'
        'service:管理后台定时同步与 Boss Web 守护服务'
        'list-skills:查看技能概览或完整子树'
        'search-skills:按多个关键词搜索技能'
        'show-skill:按技能名定位入口'
        'overview:查看全部 Profile、激活状态与技能分类纵览'
        'list-profiles:查看全部 Profile 及启用状态'
        'doctor:综合自检（泄露/钩子/插件/技能规范）'
        'install-hooks:为 AI 客户端注入 SessionStart 钩子'
        'install-plugin:为 Antigravity 安装/更新 Boss 插件'
        'upgrade:升级 boss 框架（拉取本仓库更新）'
        'link-skills:为各 Harness 技能目录投影 boss 单一入口'
        'migrate-home:把 boss 仓库从旧路径迁至 ~/.boss 并刷新全链路'
        'link-claude-skills:（兼容别名）为 ~/.claude/skills 投影 boss 入口'
        'sync-skills:同步第三方技能'
        'build-system-prompt:合成并链接全局系统上下文'
        'setup-runtime:安装或检查独立运行环境'
        'bun:使用 boss 内置 Bun 运行时'
        'uv:使用 boss 内置 uv 工具'
        'python:使用 boss 内置 Python 运行时'
        'node:使用 boss 内置 Node.js 运行时'
        'npm:使用 boss 内置 npm 工具'
      )
      _describe 'boss command' commands
    fi
    return
  fi

  case "$command" in
    artifacts)
      if [[ "$prev" == "--project-dir" || "$prev" == "-C" ]]; then
        _files -/
        return
      fi
      if [[ "$prev" == "--spec" || "$prev" == "--open" || "$prev" == "-p" || "$prev" == "--port" ]]; then
        return
      fi
      if [[ "$cur" == -* ]]; then
        options=(
          '--project-dir:项目工作区目录'
          '-C:项目工作区目录'
          '--spec:定位到指定 Spec'
          '--open:直接打开指定 artifact'
          '-p:指定 Boss Web 端口'
          '--port:指定 Boss Web 端口'
          '--no-open:仅注册并打印 URL，不打开浏览器'
          '-h:查看帮助'
          '--help:查看帮助'
        )
        _describe 'artifacts option' options
      else
        actions=('unregister:从工作区列表移除项目')
        _describe 'action' actions
        _files -/
      fi
      ;;
    kanban)
      if [[ "$prev" == "--project-dir" || "$prev" == "-C" ]]; then
        _files -/
        return
      fi
      if [[ "$prev" == "--mode" ]]; then
        options=('serial:串行模式' 'parallel:并行模式')
        _describe 'kanban mode' options
        return
      fi
      if [[ "$prev" == "--wip-limit" || "$prev" == "-p" || "$prev" == "--port" ]]; then
        return
      fi
      if [[ "$cur" == -* ]]; then
        options=(
          '--project-dir:项目工作区目录'
          '-C:项目工作区目录'
          '--mode:首次初始化交付模式（serial|parallel）'
          '--wip-limit:首次初始化进行中上限'
          '--init-only:仅初始化纯数据骨架'
          '--no-open:不自动打开浏览器'
          '-p:指定 Boss Web 端口'
          '--port:指定 Boss Web 端口'
          '-h:查看帮助'
          '--help:查看帮助'
        )
        _describe 'kanban option' options
      else
        actions=('stop:提示使用 boss service stop web')
        _describe 'action' actions
        _files -/
      fi
      ;;
    code)
      if [[ "$prev" == "-p" || "$prev" == "--port" ]]; then
        return
      fi
      if [[ "$cur" == -* ]]; then
        options=('-p:指定端口' '--port:指定端口' '-h:查看帮助' '--help:查看帮助')
        _describe 'command option' options
      else
        actions=('stop:停止服务')
        _describe 'action' actions
        _files -/
      fi
      ;;
    service)
      if (( CURRENT == 3 )); then
        if [[ "$cur" == -* ]]; then
          options=('-h:查看帮助' '--help:查看帮助')
          _describe 'command option' options
        else
          actions=(
            'start:安装并启用后台服务'
            'stop:停止并停用后台服务'
            'restart:按已保存或新参数重启服务'
            'status:查看服务状态与最近执行记录'
            'run:立即在前台执行一次同步'
            'logs:查看后台日志（sync 或 web）'
            'uninstall:停止并删除系统级服务配置'
          )
          _describe 'service subcommand' actions
        fi
        return
      fi
      if (( CURRENT == 4 )) && [[ "${words[3]}" != "run" ]] && [[ "$cur" != -* ]]; then
        targets=('all:全部服务' 'sync:定时同步服务' 'web:Boss Web 守护服务')
        _describe 'service target' targets
      fi
      case "${words[3]}" in
        start|restart)
          if [[ "$prev" == "--at" || "$prev" == "--interval" || "$prev" == "--port" || "$prev" == "-p" || "$prev" == "--host" ]]; then
            return
          fi
          options=(
            '--at:每天固定时间点同步（格式 HH:MM）'
            '--interval:按固定间隔同步（如 6h、30m）'
            '--only-private:仅同步已启用的私有 Profile'
            '--all:同步默认与全部已启用私有 Profile'
            '--port:指定 Boss Web 端口（默认 3055）'
            '-p:指定 Boss Web 端口（默认 3055）'
            '--host:指定 Boss Web 监听地址'
            '-h:查看帮助'
            '--help:查看帮助'
          )
          _describe 'service option' options
          ;;
        status)
          options=('--json:以 JSON 格式输出状态' '-h:查看帮助' '--help:查看帮助')
          _describe 'service option' options
          ;;
        run)
          options=(
            '--only-private:仅同步已启用的私有 Profile'
            '--all:同步默认与全部已启用私有 Profile'
            '-h:查看帮助'
            '--help:查看帮助'
          )
          _describe 'service option' options
          ;;
        logs)
          if [[ "$prev" == "-n" || "$prev" == "--lines" ]]; then
            return
          fi
          options=('-n:显示最近 N 行日志' '--lines:显示最近 N 行日志' '-h:查看帮助' '--help:查看帮助')
          _describe 'service option' options
          ;;
        stop|uninstall)
          options=('-h:查看帮助' '--help:查看帮助')
          _describe 'service option' options
          ;;
      esac
      ;;
    install-plugin)
      options=(
        '--check:仅检查插件安装状态'
        '--uninstall:卸载 Antigravity Boss 插件'
        '--force:强制创建并安装'
        '-h:查看帮助'
        '--help:查看帮助'
      )
      _describe 'install-plugin option' options
      ;;
    list-skills)
      skill_dirs=("${(@f)$(command boss _complete skill-dirs "$cur" 2>/dev/null)}")
      (( ${#skill_dirs} )) && _describe 'skill directory' skill_dirs
      ;;
    overview)
      if [[ "$cur" == -* ]]; then
        options=(
          '--tree:完整展开各 Profile 技能树'
          '--json:输出 JSON 格式'
          '-i:启动只读交互式纵览界面'
          '--interactive:启动只读交互式纵览界面'
          '-h:查看帮助'
          '--help:查看帮助'
        )
        _describe 'command option' options
      else
        profiles=(${(f)"$(command boss _complete profiles "$cur" 2>/dev/null)"})
        (( ${#profiles} )) && _describe 'profile' profiles
      fi
      ;;
    search-skills)
      if [[ "$prev" == "--limit" ]]; then
        return
      fi
      options=('--limit:最多显示几条结果' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    doctor)
      options=(
        '-s:检查技能规范与死链'
        '--skill:检查技能规范与死链'
        '--all:同时执行环境自检与技能检查'
        '--include-synced:同步技能也检查链接'
        '--strict:有警告也失败'
        '-h:查看帮助'
        '--help:查看帮助'
      )
      _describe 'command option' options
      ;;
    install-hooks)
      if [[ "$prev" == "--client" ]]; then
        options=('all:全部已安装客户端' 'claude:Claude Code' 'antigravity:Antigravity')
        _describe 'client' options
        return
      fi
      options=('--client:指定目标客户端' '--check:仅检查钩子状态' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    link-skills)
      if [[ "$prev" == "--harness" ]]; then
        options=('all:全部受管 Harness' 'agents:通用规范 (~/.agents/skills)' 'claude:Claude Code (~/.claude/skills)')
        _describe 'harness' options
        return
      fi
      options=('--harness:指定目标 Harness' '--replace:冲突时不询问，备份后替换' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    migrate-home)
      if [[ "$prev" == "--to" ]]; then
        _files -/
        return
      fi
      options=('--to:指定目标仓库路径（默认 ~/.boss）' '--dry-run:仅预览迁移计划' '-y:跳过交互确认' '--yes:跳过交互确认' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    link-claude-skills)
      options=('--replace-claude-skills:冲突时不询问，备份后替换' '--replace:冲突时不询问，备份后替换' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    build-system-prompt)
      options=('--replace-system-targets:已有内容时不询问，备份后替换' '--no-link:只合成不链接' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    sync-skills)
      options=(
        '--check:仅检查更新，不写入文件'
        '--only-private:仅同步已启用的私有 Profile'
        '-j:Git 上游源最大并发数'
        '--jobs:Git 上游源最大并发数'
        '-h:查看帮助'
        '--help:查看帮助'
      )
      _describe 'command option' options
      ;;
    upgrade)
      options=('--check:仅检查是否有更新，不拉取' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    setup-runtime)
      options=('-s:查看运行环境状态' '--status:查看运行环境状态' '-h:查看帮助' '--help:查看帮助')
      _describe 'command option' options
      ;;
    bun|python|node)
      _files
      ;;
  esac
}

# 直接 source 时也能工作，不要求用户额外调整 fpath。
if ! typeset -f compdef >/dev/null 2>&1; then
  autoload -Uz compinit
  compinit
fi
compdef _boss_completion boss
