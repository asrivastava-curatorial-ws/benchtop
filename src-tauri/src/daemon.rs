//! Servers that outlive the window: `benchtop languagetool serve` and `benchtop server serve` run
//! as processes of their own, started from the window, the command line or at login. This is what
//! the two share: starting such a process, telling whether a recorded one still runs, stopping
//! it, and the login entry of each system.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// One kind of server: how it is started and what it is called at login.
pub struct Daemon {
    /// Used in file names and the macOS label: languagetool, server.
    #[cfg_attr(windows, allow(dead_code))]
    pub slug: &'static str,
    /// Shown in login items and Windows' Run key.
    pub title: &'static str,
    #[cfg_attr(windows, allow(dead_code))]
    pub comment: &'static str,
    /// Benchtop's arguments that run it, such as ["languagetool", "serve"].
    pub args: &'static [&'static str],
}

/// A command without a console window on Windows.
pub fn background(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window for Java, taskkill or reg.
        command.creation_flags(0x0800_0000);
    }
    command
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or_default()
}

/// The program to start: the AppImage itself when running from one (its mounted copy goes away
/// with this process), else this executable.
pub fn launcher() -> Result<PathBuf, String> {
    if let Some(image) = std::env::var_os("APPIMAGE") {
        return Ok(PathBuf::from(image));
    }
    std::env::current_exe().map_err(|e| format!("Cannot find Benchtop's program: {e}"))
}

/// The command line of a process, to tell a server of ours from a stale record whose process
/// number now belongs to something else.
pub fn process_line(pid: u32) -> Option<String> {
    #[cfg(unix)]
    {
        let output = Command::new("ps")
            .args(["-o", "command=", "-p", &pid.to_string()])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        (!text.is_empty()).then_some(text)
    }
    #[cfg(windows)]
    {
        let output = background("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&output.stdout).into_owned();
        text.lines()
            .find(|l| l.contains(&format!("\"{pid}\"")))
            .map(str::to_owned)
    }
}

#[cfg(unix)]
pub fn alive(pid: u32) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    if unsafe { libc::kill(pid as libc::pid_t, 0) } != 0 {
        return false;
    }
    // One that has ended but not been collected by its parent (a zombie) counts as gone.
    Command::new("ps")
        .args(["-o", "stat=", "-p", &pid.to_string()])
        .output()
        .map(|o| {
            !String::from_utf8_lossy(&o.stdout)
                .trim_start()
                .starts_with('Z')
        })
        .unwrap_or(true)
}

/// Ends a server process (and a child of it, such as Java), first by asking. The caller has
/// checked that the process number is still the server's.
pub fn terminate(pid: u32, child: Option<u32>) {
    #[cfg(unix)]
    {
        // SAFETY: kill(2) of a process the caller recorded and checked.
        unsafe {
            libc::kill(pid as libc::pid_t, libc::SIGTERM);
        }
        let asked = Instant::now();
        while alive(pid) && asked.elapsed() < Duration::from_secs(12) {
            std::thread::sleep(Duration::from_millis(100));
        }
        if alive(pid) {
            // SAFETY: as above; the server did not stop when asked.
            unsafe {
                if let Some(child) = child {
                    libc::kill(child as libc::pid_t, libc::SIGKILL);
                }
                libc::kill(pid as libc::pid_t, libc::SIGKILL);
            }
        }
    }
    #[cfg(windows)]
    {
        let _ = Instant::now;
        let _ = Duration::from_secs;
        let _ = background("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status();
        if let Some(child) = child {
            let _ = background("taskkill")
                .args(["/PID", &child.to_string(), "/F"])
                .status();
        }
    }
}

/// Whether a port can be opened (on every address with `lan`).
pub fn port_free(port: u16, lan: bool) -> bool {
    let address: std::net::SocketAddr = if lan {
        ([0, 0, 0, 0], port).into()
    } else {
        ([127, 0, 0, 1], port).into()
    };
    std::net::TcpListener::bind(address).is_ok()
}

/// A Desktop Entry Exec argument: quoted, with the characters the spec reserves escaped.
#[cfg_attr(windows, allow(dead_code))]
fn exec_quote(arg: &str) -> String {
    let mut out = String::from("\"");
    for c in arg.chars() {
        match c {
            '"' | '`' | '$' => {
                out.push_str("\\\\");
                out.push(c);
            }
            '\\' => out.push_str("\\\\\\\\"),
            '%' => out.push_str("%%"),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

#[cfg_attr(windows, allow(dead_code))]
fn xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[cfg(windows)]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

impl Daemon {
    /// Starts the server as a process of its own, outliving this one.
    pub fn spawn(&self, by: &str) -> Result<Child, String> {
        let mut command = Command::new(launcher()?);
        command
            .args(self.args)
            .args(["--by", by, "--log"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // SAFETY: setsid is async-signal-safe; the server leaves this process's session.
            unsafe {
                command.pre_exec(|| {
                    libc::setsid();
                    Ok(())
                });
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000 | 0x0000_0200);
        }
        command
            .spawn()
            .map_err(|e| format!("Could not start {}: {e}", self.title))
    }

    /// Whether a recorded process is this kind of server.
    pub fn owns(&self, pid: u32) -> bool {
        process_line(pid).is_some_and(|line| {
            let line = line.to_lowercase();
            if cfg!(windows) {
                line.contains("benchtop")
            } else {
                line.contains(&self.args.join(" "))
            }
        })
    }

    /// The XDG autostart entry that runs the server when you log in (Linux).
    #[cfg_attr(windows, allow(dead_code))]
    pub fn desktop_entry(&self, program: &Path) -> String {
        format!(
            "[Desktop Entry]\nType=Application\nName={} server\nComment={}\nExec={} {} --by login --log\nTerminal=false\nNoDisplay=true\nX-GNOME-Autostart-enabled=true\n",
            self.title,
            self.comment,
            exec_quote(&program.display().to_string()),
            self.args.join(" ")
        )
    }

    /// The launch agent that runs the server when you log in (macOS).
    #[cfg_attr(windows, allow(dead_code))]
    pub fn launch_agent(&self, program: &Path, log: &Path) -> String {
        let args: String = self
            .args
            .iter()
            .copied()
            .chain(["--by", "login", "--log"])
            .map(|a| format!("    <string>{}</string>\n", xml(a)))
            .collect();
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n  <key>Label</key><string>{}.{}</string>\n  <key>ProgramArguments</key>\n  <array>\n    <string>{}</string>\n{args}  </array>\n  <key>RunAtLoad</key><true/>\n  <key>StandardErrorPath</key><string>{}</string>\n</dict>\n</plist>\n",
            crate::cli::IDENTIFIER,
            self.slug,
            xml(&program.display().to_string()),
            xml(&log.display().to_string())
        )
    }

    /// The command Windows runs at login (the Run key's value).
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn run_value(&self, program: &Path) -> String {
        format!(
            "\"{}\" {} --by login --log",
            program.display(),
            self.args.join(" ")
        )
    }

    #[cfg_attr(windows, allow(dead_code))]
    fn autostart_file(&self) -> Option<PathBuf> {
        if cfg!(target_os = "macos") {
            dirs::home_dir().map(|h| {
                h.join("Library/LaunchAgents").join(format!(
                    "{}.{}.plist",
                    crate::cli::IDENTIFIER,
                    self.slug
                ))
            })
        } else if cfg!(windows) {
            None
        } else {
            dirs::config_dir().map(|c| {
                c.join("autostart")
                    .join(format!("benchtop-{}.desktop", self.slug))
            })
        }
    }

    pub fn autostart_enabled(&self) -> bool {
        #[cfg(windows)]
        {
            background("reg")
                .args(["query", RUN_KEY, "/v", self.title])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|s| s.success())
        }
        #[cfg(not(windows))]
        {
            self.autostart_file().is_some_and(|f| f.is_file())
        }
    }

    /// Starts the server when you log in (or stops doing so).
    pub fn set_autostart(&self, log: &Path, on: bool) -> Result<(), String> {
        let program = launcher()?;
        #[cfg(windows)]
        {
            let _ = log;
            let mut command = background("reg");
            if on {
                command.args([
                    "add",
                    RUN_KEY,
                    "/v",
                    self.title,
                    "/t",
                    "REG_SZ",
                    "/d",
                    &self.run_value(&program),
                    "/f",
                ]);
            } else {
                command.args(["delete", RUN_KEY, "/v", self.title, "/f"]);
            }
            let status = command
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map_err(|e| e.to_string())?;
            if on && !status.success() {
                return Err("Windows did not accept the login entry.".into());
            }
            Ok(())
        }
        #[cfg(not(windows))]
        {
            let file = self
                .autostart_file()
                .ok_or("Cannot find the folder for login items.")?;
            if !on {
                return match std::fs::remove_file(&file) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                    _ => Ok(()),
                };
            }
            if let Some(parent) = file.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let text = if cfg!(target_os = "macos") {
                self.launch_agent(&program, log)
            } else {
                self.desktop_entry(&program)
            };
            std::fs::write(&file, text).map_err(|e| format!("Cannot write {}: {e}", file.display()))
        }
    }
}
