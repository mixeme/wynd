//go:build linux

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

const (
	ptraceGetSyscallInfo = 0x420e

	prSetNoNewPrivs  = 0x26
	prSetSeccomp     = 0x16
	seccompModeFilt  = 0x2
	seccompRetAllow  = 0x7fff0000
	seccompRetTrace  = 0x7ff00000

	oTracesysgood = 0x1
	oTracefork    = 0x2
	oTracevfork   = 0x4
	oTraceclone   = 0x8
	oTraceseccomp = 0x80

	eventSeccomp = 7
)

func ptraceCall(req, pid, addr, data uintptr) (uintptr, syscall.Errno) {
	r, _, e := syscall.Syscall6(syscall.SYS_PTRACE, req, pid, addr, data, 0, 0)
	return r, e
}

func prctl(req, arg2, arg3 uintptr) (uintptr, syscall.Errno) {
	r, _, e := syscall.Syscall(syscall.SYS_PRCTL, req, arg2, arg3)
	return r, e
}

type Result struct {
	Phase            string `json:"phase"`
	TargetHit        bool   `json:"targetHit"`
	Err              string `json:"err,omitempty"`
	SyscallNr        uint64 `json:"syscallNr,omitempty"`
	OldPath          string `json:"oldPath,omitempty"`
	NewPath          string `json:"newPath,omitempty"`
	WpidAtHit        int    `json:"wpidAtHit,omitempty"`
	MainPid          int    `json:"mainPid"`
	TrackedTidsCount int    `json:"trackedTidsCount"`
	SeccompStops     int    `json:"seccompStops"`
	SyscallInfoOp    byte   `json:"syscallInfoOp,omitempty"`
}

type filter struct {
	Code uint16
	Jt   uint8
	Jf   uint8
	K    uint32
}

type fprog struct {
	Len uint16
	Pad [6]byte // alignment for pointer on 64-bit? struct SockFprog { unsigned short len; padding; struct sock_filter *filter; }
	Ptr uintptr
}

func runChild(wynd, src, dest string) {
	// BPF: load nr; if nr==82 or 264 or 316 -> RET TRACE else RET ALLOW
	f := []filter{
		{Code: 0x20, K: 0},                                 // LD W ABS nr (offset 0)
		{Code: 0x15, Jt: 3, Jf: 0, K: 82},                  // JEQ 82 -> TRACE
		{Code: 0x15, Jt: 2, Jf: 0, K: 264},                 // JEQ 264 -> TRACE
		{Code: 0x15, Jt: 1, Jf: 0, K: 316},                 // JEQ 316 -> TRACE
		{Code: 0x06, K: seccompRetAllow},                   // RET ALLOW
		{Code: 0x06, K: seccompRetTrace},                   // RET TRACE
	}
	// Build SockFprog layout explicitly using unsafe-compatible struct:
	type sockFprog struct {
		Len uint16
		// 6 bytes implicit padding
		Filter *filter
	}
	prog := sockFprog{Len: uint16(len(f)), Filter: &f[0]}

	if _, e := prctl(prSetNoNewPrivs, 1, 0); e != 0 {
		fmt.Fprintln(os.Stderr, "prctl NO_NEW_PRIVS:", e)
		os.Exit(101)
	}
	if _, e := prctl(prSetSeccomp, seccompModeFilt, uintptr(unsafe.Pointer(&prog))); e != 0 {
		fmt.Fprintln(os.Stderr, "prctl SECCOMP:", e)
		os.Exit(102)
	}
	if r, e := ptraceCall(0, 0, 0, 0); e != 0 || r != 0 { // PTRACE_TRACEME
		fmt.Fprintln(os.Stderr, "PTRACE_TRACEME:", r, e)
		os.Exit(103)
	}
	env := append(os.Environ(), "WYND_DATA_DIR="+src)
	if err := syscall.Exec(wynd, []string{wynd, "backup", dest}, env); err != nil {
		fmt.Fprintln(os.Stderr, "exec:", err)
		os.Exit(104)
	}
}

func outJSON(r Result) {
	b, _ := json.Marshal(r)
	fmt.Printf("\nTRACEKILL_JSON=%s\n", string(b))
}

func killAll(pid int) {
	_ = syscall.Kill(-pid, syscall.SIGKILL)
	_ = syscall.Kill(pid, syscall.SIGKILL)
}

func readCStr(pid int, ptr uint64) string {
	if ptr < 4096 || ptr >= 0x800000000000 {
		return ""
	}
	f, err := os.Open(fmt.Sprintf("/proc/%d/mem", pid))
	if err != nil {
		return ""
	}
	defer f.Close()
	b := make([]byte, 1024)
	n, err := syscall.Pread(int(f.Fd()), b, int64(ptr))
	if n <= 0 || (err != nil && err != syscall.EINTR) {
		return ""
	}
	b = b[:n]
	for i, c := range b {
		if c == 0 {
			return string(b[:i])
		}
	}
	return string(b)
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "child" {
		runChild(os.Args[2], os.Args[3], os.Args[4])
		return
	}

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	phase, wynd, src, dest := os.Args[1], os.Args[2], os.Args[3], os.Args[4]
	destAbs, _ := filepath.Abs(dest)
	targetOld := filepath.Join(destAbs, "wynd.db.vacuum")

	exePath, _ := os.Executable()
	cmd := exec.Command(exePath, "child", wynd, src, destAbs)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} // child calls PTRACE_TRACEME itself after seccomp
	res := Result{Phase: phase}
	if err := cmd.Start(); err != nil {
		res.Err = "start: " + err.Error()
		outJSON(res)
		return
	}
	pid := cmd.Process.Pid
	res.MainPid = pid

	var st syscall.WaitStatus
	if _, err := syscall.Wait4(pid, &st, 0, nil); err != nil {
		res.Err = "initial wait4: " + err.Error()
		outJSON(res)
		return
	}
	opts := uintptr(oTracesysgood | oTracefork | oTracevfork | oTraceclone | oTraceseccomp)
	if _, e := ptraceCall(syscall.PTRACE_SETOPTIONS, uintptr(pid), 0, opts); e != 0 {
		res.Err = "setoptions: " + e.Error()
		killAll(pid)
		outJSON(res)
		return
	}
	if _, e := ptraceCall(syscall.PTRACE_CONT, uintptr(pid), 0, 0); e != 0 {
		res.Err = "initial PTRACE_CONT: " + e.Error()
		killAll(pid)
		outJSON(res)
		return
	}

	tids := map[int]bool{pid: true}
	exitTid := 0

	deadline := time.Now().Add(30 * time.Second)
loop:
	for time.Now().Before(deadline) {
		var ws syscall.WaitStatus
		wpid, err := syscall.Wait4(-1, &ws, syscall.WALL|syscall.WNOHANG, nil)
		if err != nil {
			res.Err = "wait4: " + err.Error()
			break
		}
		if wpid == 0 {
			if len(tids) == 0 {
				break
			}
			time.Sleep(1 * time.Millisecond)
			continue
		}
		if ws.Exited() || ws.Signaled() {
			delete(tids, wpid)
			if len(tids) == 0 {
				break
			}
			continue
		}
		if !ws.Stopped() {
			ptraceCall(syscall.PTRACE_CONT, uintptr(wpid), 0, 0)
			continue
		}
		sig := int(ws.StopSignal())
		ev := int((ws >> 16) & 0xffff)

		if ev == eventSeccomp {
			res.SeccompStops++
			var buf [88]byte
			_, e := ptraceCall(ptraceGetSyscallInfo, uintptr(wpid), 80, uintptr(unsafe.Pointer(&buf[0])))
			if e != 0 {
				res.Err = "get_syscall_info on seccomp: " + e.Error()
				break
			}
			op := buf[0]
			nr := *(*uint64)(unsafe.Pointer(&buf[24]))
			args := (*[6]uint64)(unsafe.Pointer(&buf[32]))
			var oldp, newp string
			if nr == 82 {
				oldp, newp = readCStr(pid, args[0]), readCStr(pid, args[1])
			} else {
				oldp, newp = readCStr(pid, args[1]), readCStr(pid, args[3])
			}
			if filepath.Clean(oldp) == targetOld {
				if phase == "entry" {
					res.TargetHit = true
					res.SyscallNr = nr
					res.OldPath = oldp
					res.NewPath = newp
					res.WpidAtHit = wpid
					res.TrackedTidsCount = len(tids)
					res.SyscallInfoOp = op
					killAll(pid)
					break loop
				}
				// phase == "exit": resume only this thread with PTRACE_SYSCALL to catch its syscall exit
				exitTid = wpid
				ptraceCall(syscall.PTRACE_SYSCALL, uintptr(wpid), 0, 0)
				continue
			}
			ptraceCall(syscall.PTRACE_CONT, uintptr(wpid), 0, 0)
			continue
		}

		if ev != 0 {
			if ev == syscall.PTRACE_EVENT_FORK || ev == syscall.PTRACE_EVENT_VFORK || ev == syscall.PTRACE_EVENT_CLONE {
				var msg uint
				ptraceCall(syscall.PTRACE_GETEVENTMSG, uintptr(wpid), 0, uintptr(unsafe.Pointer(&msg)))
				if msg != 0 {
					tids[int(msg)] = true
				}
			}
			ptraceCall(syscall.PTRACE_CONT, uintptr(wpid), 0, 0)
			continue
		}

		if sig == (int(syscall.SIGTRAP) | 0x80) && wpid == exitTid && phase == "exit" {
			var buf [88]byte
			ptraceCall(ptraceGetSyscallInfo, uintptr(wpid), 80, uintptr(unsafe.Pointer(&buf[0])))
			if buf[0] == 2 {
				res.TargetHit = true
				res.WpidAtHit = wpid
				res.TrackedTidsCount = len(tids)
				res.SyscallInfoOp = buf[0]
				killAll(pid)
				break loop
			}
			ptraceCall(syscall.PTRACE_SYSCALL, uintptr(wpid), 0, 0)
			continue
		}

		deliver := uintptr(0)
		if sig != int(syscall.SIGTRAP) {
			deliver = uintptr(sig)
		}
		ptraceCall(syscall.PTRACE_CONT, uintptr(wpid), 0, deliver)
	}

	if !res.TargetHit {
		res.TrackedTidsCount = len(tids)
		killAll(pid)
	}
	// Reap remaining tracees so no orphaned stopped processes remain
	reapDeadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(reapDeadline) {
		var ws syscall.WaitStatus
		_, err := syscall.Wait4(-1, &ws, syscall.WALL|syscall.WNOHANG, nil)
		if err != nil {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	outJSON(res)
}
