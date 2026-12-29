# boss CLI 的 PowerShell 原生命令补全。
$BossArgumentCompleter = {
    param($wordToComplete, $commandAst, $cursorPosition)

    $elements = @($commandAst.CommandElements | ForEach-Object { $_.Extent.Text })
    $command = if ($elements.Count -ge 2) { $elements[1] } else { "" }
    $isTopLevel = $elements.Count -eq 1 -or ($elements.Count -eq 2 -and $wordToComplete -ne "")
    $candidates = @()

    if ($isTopLevel) {
        if ($wordToComplete.StartsWith("-")) {
            $candidates = @("-h", "--help")
        } else {
            $candidates = @("artifacts", "kanban", "code", "service", "list-skills", "search-skills", "show-skill", "overview", "list-profiles", "doctor", "install-hooks", "install-plugin", "link-skills", "migrate-home", "link-claude-skills", "sync-skills", "build-system-prompt", "upgrade", "setup-runtime", "bun", "uv", "python", "node", "npm")
        }
    } else {
        switch ($command) {
            "artifacts" {
                $candidates = @("unregister", "--project-dir", "-C", "--spec", "--open", "--no-open", "-p", "--port", "-h", "--help")
            }
            "kanban" {
                $candidates = @("stop", "--project-dir", "-C", "--mode", "--wip-limit", "--init-only", "--no-open", "-p", "--port", "-h", "--help")
            }
            "code" {
                $candidates = @("stop", "-p", "--port", "-h", "--help")
            }
            "service" {
                $subcommand = if ($elements.Count -ge 3) { $elements[2] } else { "" }
                $isServiceSub = $elements.Count -eq 2 -or ($elements.Count -eq 3 -and $wordToComplete -ne "")
                if ($isServiceSub) {
                    if ($wordToComplete.StartsWith("-")) {
                        $candidates = @("-h", "--help")
                    } else {
                        $candidates = @("start", "stop", "restart", "status", "run", "logs", "uninstall")
                    }
                } else {
                    $targets = @("all", "sync", "web")
                    switch ($subcommand) {
                        { $_ -in @("start", "restart") } {
                            $candidates = $targets + @("--at", "--interval", "--only-private", "--all", "--port", "-p", "--host", "-h", "--help")
                        }
                        "status" {
                            $candidates = $targets + @("--json", "-h", "--help")
                        }
                        "run" {
                            $candidates = @("--only-private", "--all", "-h", "--help")
                        }
                        "logs" {
                            $candidates = @("sync", "web", "-n", "--lines", "-h", "--help")
                        }
                        { $_ -in @("stop", "uninstall") } {
                            $candidates = $targets + @("-h", "--help")
                        }
                    }
                }
            }
            "install-plugin" {
                $candidates = @("--check", "--uninstall", "--force", "-h", "--help")
            }
            "list-skills" {
                $candidates = @(& boss _complete skill-dirs $wordToComplete 2>$null)
            }
            "overview" {
                $options = @("--tree", "--json", "-i", "--interactive", "-h", "--help")
                if ($wordToComplete.StartsWith("-")) {
                    $candidates = $options
                } else {
                    $candidates = @(& boss _complete profiles $wordToComplete 2>$null) + $options
                }
            }
            "search-skills" {
                $candidates = @("--limit", "-h", "--help")
            }
            "doctor" {
                $candidates = @("-s", "--skill", "--all", "--include-synced", "--strict", "-h", "--help")
            }
            "install-hooks" {
                $candidates = @("--client", "--check", "-h", "--help")
            }
            "link-skills" {
                $candidates = @("--harness", "--replace", "-h", "--help")
            }
            "migrate-home" {
                $candidates = @("--to", "--dry-run", "-y", "--yes", "-h", "--help")
            }
            "link-claude-skills" {
                $candidates = @("--replace-claude-skills", "--replace", "-h", "--help")
            }
            "build-system-prompt" {
                $candidates = @("--replace-system-targets", "--no-link", "-h", "--help")
            }
            "sync-skills" {
                $candidates = @("--check", "--only-private", "-j", "--jobs", "-h", "--help")
            }
            "upgrade" {
                $candidates = @("--check", "-h", "--help")
            }
            "setup-runtime" {
                $candidates = @("-s", "--status", "-h", "--help")
            }
        }
    }

    $candidates |
        Where-Object { $_ -and $_.StartsWith($wordToComplete, [System.StringComparison]::OrdinalIgnoreCase) } |
        Sort-Object -Unique |
        ForEach-Object {
            [System.Management.Automation.CompletionResult]::new($_, $_, "ParameterValue", $_)
        }
}

# 同一终端重复加载时不重复注册补全器。
if (-not $global:BossCompletionIsRegistered) {
    Register-ArgumentCompleter -Native -CommandName boss -ScriptBlock $BossArgumentCompleter
    $global:BossCompletionIsRegistered = $true
}
