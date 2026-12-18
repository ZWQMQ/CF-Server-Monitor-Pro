// Best-effort command guardrails for the AI Ops Assistant, ported from CloudSSH agent/safety.ts.
// NOT a shell sandbox: wrappers/obfuscation can bypass regex checks; high-risk commands pause
// for explicit approval in confirm_risky (普通模式) and for a 5-second frontend countdown in
// autonomous (Auto 模式).

export function isBlockedCommand(command) {
  const trimmed = String(command ?? '').trim();
  const normalized = trimmed.toLowerCase();

  if (trimmed.includes(':(){ :|:& };:') || trimmed.includes('fork while fork')) {
    return { blocked: true, reason: '禁止执行 Fork Bomb (资源耗尽攻击)' };
  }

  const rmPattern = /(?:^|[\s;&|()])(?:[^\s;&|()]*\/)?rm\s+((?:-[^\s;&|()<>]+[ \t]+)+)([^\n;&|)<>]+)/g;
  for (const rmMatch of normalized.matchAll(rmPattern)) {
    const flags = rmMatch[1].trim().split(/[ \t]+/);
    const shortFlags = flags.filter((flag) => /^-[a-z]+$/.test(flag)).join('');
    if ((shortFlags.includes('r') || flags.includes('--recursive')) &&
        (shortFlags.includes('f') || flags.includes('--force'))) {
      const args = rmMatch[2].match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) ?? [];
      if (args.some((arg) => /^(\/|~\/?|\/\*|\*|'\/'|"\/")$/.test(arg))) {
        return { blocked: true, reason: '禁止执行高危删除操作 (rm -rf /)' };
      }
      if (/\$[({]|`/.test(rmMatch[2])) {
        return { blocked: true, reason: '禁止在 rm -rf 中使用 shell 替换（可能展开为根目录）' };
      }
    }
  }

  if (/(^|[\s;&|()])(?:[^\s;&|()]*\/)?mkfs(\.[a-z0-9]+)?\s+/.test(normalized)) {
    return { blocked: true, reason: '禁止格式化磁盘' };
  }
  if (/(^|[\s;&|()])(?:[^\s;&|()]*\/)?dd\s+.*of=\/dev\/(sd|hd|nvme|vd)[a-z0-9]/.test(normalized)) {
    return { blocked: true, reason: '禁止覆盖块设备' };
  }

  return { blocked: false };
}

export function needsConfirmation(command) {
  const trimmed = String(command ?? '').trim();
  const normalized = trimmed.toLowerCase();
  const executionPrefix =
    String.raw`(?:^|[;&|()\n])\s*` +
    String.raw`(?:(?:sudo|env|command|exec|nohup|busybox)\s+(?:[^\s;&|()]+\s+)*?)?` +
    String.raw`(?:[^\s;&|()]*\/)?`;

  const DANGEROUS_PATTERNS = [
    { pattern: /\$(?:\{ifs[^}]*\}|ifs\b)/, reason: '使用 IFS 动态构造命令' },
    { pattern: new RegExp(`${executionPrefix}eval(?=\\s|[;&|()]|$)`), reason: 'eval 动态执行命令' },
    {
      pattern: new RegExp(`${executionPrefix}(?:sh|bash|dash|ash|zsh|ksh|fish)(?=\\s|[;&|()]|$)`),
      reason: 'Shell 包裹或脚本执行'
    },
    {
      pattern: new RegExp(
        executionPrefix +
        String.raw`(?:python(?:\d+(?:\.\d+)*)?|pypy\d*|perl|ruby|node(?:js)?|php|` +
        String.raw`lua(?:\d+(?:\.\d+)*)?|awk|gawk|mawk)(?=\s|[;&|()]|$)`
      ),
      reason: '解释器执行代码或脚本'
    },
    {
      pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:sh|bash|dash|ash|zsh|ksh|fish)\s+-[^\s;&|()]*c(?=\s|[;&|()]|$)/,
      reason: 'Shell 动态代码执行'
    },
    {
      pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:python\d*|perl|ruby|node(?:js)?|php|lua)\s+(?:-[cer]|--eval)(?=\s|[;&|()]|$)/,
      reason: '解释器动态代码执行'
    },
    { pattern: new RegExp(`${executionPrefix}(?:source|\\.)(?=\\s)`), reason: '在当前 Shell 执行脚本' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?rm(?=\s|[;&|()]|$)/, reason: '删除文件操作' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?reboot(?=\s|[;&|()]|$)/, reason: '重启服务器' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?shutdown(?=\s|[;&|()]|$)/, reason: '关闭服务器' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?halt(?=\s|[;&|()]|$)/, reason: '停止服务器' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?poweroff(?=\s|[;&|()]|$)/, reason: '关闭服务器电源' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?init\s+[06](?=\s|[;&|()]|$)/, reason: '更改运行级别(关机或重启)' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?passwd(?=\s|[;&|()]|$)/, reason: '修改密码' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?chown(?=\s|[;&|()]|$)/i, reason: '修改文件所有者' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?chmod(?=\s|[;&|()]|$)/i, reason: '修改文件权限' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?fdisk(?=\s|[;&|()]|$)/, reason: '磁盘分区操作' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?parted(?=\s|[;&|()]|$)/, reason: '磁盘分区操作' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?dd(?=\s|[;&|()]|$)/, reason: '低级磁盘拷贝/覆盖' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?iptables\s+-f(?=\s|[;&|()]|$)/i, reason: '清空防火墙规则' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?iptables\s+-x(?=\s|[;&|()]|$)/i, reason: '清空自定义链表' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?ufw\s+disable(?=\s|[;&|()]|$)/i, reason: '禁用防火墙' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?kill\s+-9\s+(-1|0|1)(?=\s|[;&|()]|$)/, reason: '杀死全部进程' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?kill\s+--signal\s+sigkill(?=\s|[;&|()]|$)/i, reason: '杀死进程' },
    { pattern: /(?:[^\s;&|()]*\/)?(curl|wget)\b[^|]*\|\s*(?:[^\s;&|()]*\/)?(sh|bash)(?=\s|[;&|()]|$)/i, reason: '远程下载并执行脚本' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?find\s+.*-delete(?=\s|[;&|()]|$)/, reason: 'find 递归删除文件' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?find\s+.*-exec\s+(?:[^\s;&|()]*\/)?rm(?=\s|[;&|()]|$)/, reason: 'find 递归执行 rm' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?find\s+.*-exec(?=\s|[;&|()]|$)/, reason: 'find 执行外部命令' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:sed\s+-i|perl\s+-i|ruby\s+-i|tee|truncate|shred|cp|mv|install|ln)(?=\s|[;&|()]|$)/, reason: '修改或覆盖文件' },
    { pattern: /(?:^|[\s;&|()])\d?>>?\s*(?!\/dev\/null(?:\s|$|[;&|]))[^\s;&|()<>]+/, reason: '重定向写入文件' },
    { pattern: /(?:^|\s)&>>?\s*[^\s]+/, reason: '重定向写入文件' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:curl|wget|nc|netcat|ncat|socat|telnet|ssh|scp|sftp|rsync|ftp|tftp)(?=\s|[;&|()]|$)/i, reason: '网络访问或数据传输' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:apt|apt-get|yum|dnf|apk|pacman|zypper)(?=\s|[;&|()]|$)/i, reason: '软件包管理操作' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?systemctl\s+(?:stop|start|restart|reload|disable|enable|mask|unmask|daemon-reload|kill)(?=\s|[;&|()]|$)/i, reason: '修改系统服务状态' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:service|rc-service)\s+\S+\s+(?:stop|start|restart|reload|disable|enable)(?=\s|[;&|()]|$)/i, reason: '修改系统服务状态' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:kill|pkill|killall)(?=\s|[;&|()]|$)/i, reason: '终止进程' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:useradd|userdel|usermod|groupadd|groupdel|groupmod|visudo|crontab)(?=\s|[;&|()]|$)/i, reason: '修改系统用户、权限或定时任务' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:iptables|nft|ufw|firewall-cmd)(?=\s|[;&|()]|$)/i, reason: '修改防火墙规则' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:docker|podman)\s+(?:rm|rmi|stop|kill|restart|prune)(?=\s|[;&|()]|$)/i, reason: '修改或删除容器' },
    { pattern: /(^|[\s;&|()])(?:[^\s;&|()]*\/)?(?:mount|umount|swapoff|swapon)(?=\s|[;&|()]|$)/i, reason: '挂载/卸载文件系统或交换分区' },
    { pattern: /\$\(|`/, reason: '包含命令替换或反引号动态执行' }
  ];

  for (const { pattern, reason } of DANGEROUS_PATTERNS) {
    if (pattern.test(normalized)) {
      return { required: true, reason: `${reason}，为保证安全需要确认` };
    }
  }
  return { required: false };
}
