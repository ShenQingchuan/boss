# boss CLI 的 Bash 补全：子命令、选项和技能分类目录。
_boss_completion() {
  local cur prev command line
  local commands="artifacts kanban code service list-skills search-skills show-skill overview list-profiles doctor install-hooks install-plugin link-skills migrate-home link-claude-skills sync-skills build-system-prompt upgrade setup-runtime bun uv python node npm"
  COMPREPLY=()
  cur="${COMP_WORDS[COMP_CWORD]}"
  prev="${COMP_WORDS[COMP_CWORD - 1]}"
  command="${COMP_WORDS[1]}"

  if (( COMP_CWORD == 1 )); then
    if [[ "$cur" == -* ]]; then
      COMPREPLY=( $(compgen -W "-h --help" -- "$cur") )
    else
      COMPREPLY=( $(compgen -W "$commands" -- "$cur") )
    fi
    return
  fi

  case "$command" in
    artifacts)
      if [[ "$prev" == "--project-dir" || "$prev" == "-C" ]]; then
        while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen -d -- "$cur")
        return
      fi
      if [[ "$prev" == "--spec" || "$prev" == "--open" || "$prev" == "-p" || "$prev" == "--port" ]]; then
        return
      fi
      if [[ "$cur" == -* ]]; then
        COMPREPLY=( $(compgen -W "--project-dir -C --spec --open -p --port --no-open -h --help" -- "$cur") )
      else
        COMPREPLY=( $(compgen -W "unregister" -- "$cur") )
        while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen -d -- "$cur")
      fi
      ;;
    kanban)
      if [[ "$prev" == "--project-dir" || "$prev" == "-C" ]]; then
        while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen -d -- "$cur")
        return
      fi
      if [[ "$prev" == "--mode" ]]; then
        COMPREPLY=( $(compgen -W "serial parallel" -- "$cur") )
        return
      fi
      if [[ "$prev" == "--wip-limit" || "$prev" == "-p" || "$prev" == "--port" ]]; then
        return
      fi
      if [[ "$cur" == -* ]]; then
        COMPREPLY=( $(compgen -W "--project-dir -C --mode --wip-limit --init-only --no-open -p --port -h --help" -- "$cur") )
      else
        COMPREPLY=( $(compgen -W "stop" -- "$cur") )
        while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen -d -- "$cur")
      fi
      ;;
    code)
      if [[ "$prev" == "-p" || "$prev" == "--port" ]]; then
        return
      fi
      if [[ "$cur" == -* ]]; then
        COMPREPLY=( $(compgen -W "-p --port -h --help" -- "$cur") )
      else
        COMPREPLY=( $(compgen -W "stop" -- "$cur") )
        while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen -d -- "$cur")
      fi
      ;;
    service)
      if (( COMP_CWORD == 2 )); then
        if [[ "$cur" == -* ]]; then
          COMPREPLY=( $(compgen -W "-h --help" -- "$cur") )
        else
          COMPREPLY=( $(compgen -W "start stop restart status run logs uninstall" -- "$cur") )
        fi
        return
      fi
      if (( COMP_CWORD == 3 )) && [[ "${COMP_WORDS[2]}" != "run" ]] && [[ "$cur" != -* ]]; then
        COMPREPLY=( $(compgen -W "all sync web" -- "$cur") )
      fi
      case "${COMP_WORDS[2]}" in
        start|restart)
          if [[ "$prev" == "--at" || "$prev" == "--interval" || "$prev" == "--port" || "$prev" == "-p" || "$prev" == "--host" ]]; then
            return
          fi
          COMPREPLY+=( $(compgen -W "--at --interval --only-private --all --port -p --host -h --help" -- "$cur") )
          ;;
        status)
          COMPREPLY+=( $(compgen -W "--json -h --help" -- "$cur") )
          ;;
        run)
          COMPREPLY=( $(compgen -W "--only-private --all -h --help" -- "$cur") )
          ;;
        logs)
          if [[ "$prev" == "-n" || "$prev" == "--lines" ]]; then
            return
          fi
          COMPREPLY+=( $(compgen -W "-n --lines -h --help" -- "$cur") )
          ;;
        stop|uninstall)
          COMPREPLY+=( $(compgen -W "-h --help" -- "$cur") )
          ;;
      esac
      ;;
    install-plugin)
      COMPREPLY=( $(compgen -W "--check --uninstall --force -h --help" -- "$cur") )
      ;;
    list-skills)
      while IFS= read -r line; do COMPREPLY+=("$line"); done < <(command boss _complete skill-dirs "$cur" 2>/dev/null)
      ;;
    overview)
      if [[ "$cur" == -* ]]; then
        COMPREPLY=( $(compgen -W "--tree --json -i --interactive -h --help" -- "$cur") )
      else
        while IFS= read -r line; do
          [[ -n "$line" ]] && COMPREPLY+=("$line")
        done < <(command boss _complete profiles "$cur" 2>/dev/null)
      fi
      ;;
    search-skills)
      if [[ "$prev" == "--limit" ]]; then return; fi
      COMPREPLY=( $(compgen -W "--limit -h --help" -- "$cur") )
      ;;
    doctor)
      COMPREPLY=( $(compgen -W "-s --skill --all --include-synced --strict -h --help" -- "$cur") )
      ;;
    install-hooks)
      if [[ "$prev" == "--client" ]]; then
        COMPREPLY=( $(compgen -W "all claude antigravity" -- "$cur") )
        return
      fi
      COMPREPLY=( $(compgen -W "--client --check -h --help" -- "$cur") )
      ;;
    link-skills)
      if [[ "$prev" == "--harness" ]]; then
        COMPREPLY=( $(compgen -W "all agents claude" -- "$cur") )
        return
      fi
      COMPREPLY=( $(compgen -W "--harness --replace -h --help" -- "$cur") )
      ;;
    migrate-home)
      if [[ "$prev" == "--to" ]]; then
        while IFS= read -r line; do COMPREPLY+=("$line"); done < <(compgen -d -- "$cur")
        return
      fi
      COMPREPLY=( $(compgen -W "--to --dry-run -y --yes -h --help" -- "$cur") )
      ;;
    link-claude-skills)
      COMPREPLY=( $(compgen -W "--replace-claude-skills --replace -h --help" -- "$cur") )
      ;;
    build-system-prompt)
      COMPREPLY=( $(compgen -W "--replace-system-targets --no-link -h --help" -- "$cur") )
      ;;
    sync-skills)
      COMPREPLY=( $(compgen -W "--check --only-private -j --jobs -h --help" -- "$cur") )
      ;;
    upgrade)
      COMPREPLY=( $(compgen -W "--check -h --help" -- "$cur") )
      ;;
    setup-runtime)
      COMPREPLY=( $(compgen -W "-s --status -h --help" -- "$cur") )
      ;;
    bun|uv|python|node|npm)
      ;;
  esac
}

complete -o bashdefault -o default -F _boss_completion boss
