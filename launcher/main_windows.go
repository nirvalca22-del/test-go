package main

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

//go:embed payload/* assets/*
var assets embed.FS

const release = "1.0.1"

// build identifica el contenido exacto del instalador (lo fija build-windows.sh). Dos instaladores
// con la misma versión pero distinto contenido (por ejemplo, otros perfiles) no comparten carpeta,
// así que abrir uno nuevo siempre reemplaza al anterior aunque la versión no cambie.
var build = "dev"

func appTag() string {
	if buildPattern.MatchString(build) {
		return release + "-" + build
	}
	return release
}

var buildPattern = regexp.MustCompile(`^[0-9a-f]{12}$`)
const title = "TEST-GO"
const noWindow = 0x08000000

var kernel = syscall.NewLazyDLL("kernel32.dll")
var user = syscall.NewLazyDLL("user32.dll")
var shell = syscall.NewLazyDLL("shell32.dll")
var cancelStartup context.CancelFunc

type runtimeError struct{ cause error }

func (e runtimeError) Error() string {
	return "Windows no pudo preparar Node.js para iniciar TEST-GO.\n\n" +
		e.cause.Error() + "\n\nComprueba tu conexión o abre la descarga oficial."
}

func utf(text string) *uint16 {
	ptr, _ := syscall.UTF16PtrFromString(strings.ReplaceAll(text, "\x00", ""))
	return ptr
}

func openLink(url string) bool {
	res, _, _ := shell.NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(utf("open"))), uintptr(unsafe.Pointer(utf(url))), 0, 0, 1)
	return res > 32
}

func dialog(parent uintptr, text string, style uintptr) uintptr {
	res, _, _ := user.NewProc("MessageBoxW").Call(parent, uintptr(unsafe.Pointer(utf(text))), uintptr(unsafe.Pointer(utf(title))), style|0x00010000)
	return res
}

type windowClass struct {
	Size        uint32
	Style       uint32
	Procedure   uintptr
	ExtraClass  int32
	ExtraWindow int32
	Instance    uintptr
	Icon        uintptr
	Cursor      uintptr
	Background  uintptr
	MenuName    uintptr
	ClassName   *uint16
	SmallIcon   uintptr
}

type point struct{ x, y int32 }
type message struct {
	window uintptr
	id     uint32
	wParam uintptr
	lParam uintptr
	time   uint32
	point  point
	priv   uint32
}

func showStartup() (uintptr, uintptr) {
	instance, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
	procedure := syscall.NewCallback(func(window, msg, wParam, lParam uintptr) uintptr {
		if msg == 0x0010 { // WM_CLOSE
			if cancelStartup != nil {
				cancelStartup()
			}
			return 0
		}
		result, _, _ := user.NewProc("DefWindowProcW").Call(window, msg, wParam, lParam)
		return result
	})
	className := utf("TestGoStartup")
	cursor, _, _ := user.NewProc("LoadCursorW").Call(0, 32512)
	class := windowClass{Style: 3, Procedure: procedure, Instance: instance, Cursor: cursor,
		Background: 16, ClassName: className}
	class.Size = uint32(unsafe.Sizeof(class))
	if result, _, _ := user.NewProc("RegisterClassExW").Call(uintptr(unsafe.Pointer(&class))); result == 0 {
		return 0, 0
	}
	width, height := uintptr(540), uintptr(155)
	getMetric := user.NewProc("GetSystemMetrics")
	screenX, _, _ := getMetric.Call(0)
	screenY, _, _ := getMetric.Call(1)
	x, y := uintptr(0), uintptr(0)
	if screenX > width {
		x = (screenX - width) / 2
	}
	if screenY > height {
		y = (screenY - height) / 2
	}
	create := user.NewProc("CreateWindowExW")
	window, _, _ := create.Call(0, uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(utf(title))), 0x00CA0000, x, y, width, height, 0, 0, instance, 0)
	if window == 0 {
		return 0, 0
	}
	heading, _, _ := create.Call(0, uintptr(unsafe.Pointer(utf("STATIC"))), uintptr(unsafe.Pointer(utf("Abriendo TEST-GO"))),
		0x50000000, 24, 15, 470, 23, window, 0, instance, 0)
	label, _, _ := create.Call(0, uintptr(unsafe.Pointer(utf("STATIC"))), uintptr(unsafe.Pointer(utf("Comprobando la aplicación…"))),
		0x50000000, 24, 49, 470, 44, window, 0, instance, 0)
	font, _, _ := syscall.NewLazyDLL("gdi32.dll").NewProc("GetStockObject").Call(17)
	for _, control := range []uintptr{heading, label} {
		user.NewProc("SendMessageW").Call(control, 0x0030, font, 1)
	}
	user.NewProc("ShowWindow").Call(window, 5)
	user.NewProc("UpdateWindow").Call(window)
	return window, label
}

func dispatchMessages() {
	var msg message
	for {
		res, _, _ := user.NewProc("PeekMessageW").Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0, 1)
		if res == 0 {
			return
		}
		user.NewProc("TranslateMessage").Call(uintptr(unsafe.Pointer(&msg)))
		user.NewProc("DispatchMessageW").Call(uintptr(unsafe.Pointer(&msg)))
	}
}

func hideProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: noWindow}
}

func supportedNode(ctx context.Context, path string) bool {
	if path == "" {
		return false
	}
	limited, stop := context.WithTimeout(ctx, 4*time.Second)
	defer stop()
	cmd := exec.CommandContext(limited, path, "--version")
	hideProcess(cmd)
	out, err := cmd.Output()
	var major, minor int
	count, _ := fmt.Sscanf(strings.TrimSpace(string(out)), "v%d.%d", &major, &minor)
	return err == nil && count == 2 && (major > 22 || major == 22 && minor >= 13)
}

func resolveNode(ctx context.Context, appData, launcherDir string, status func(string)) (string, error) {
	target := filepath.Join(appData, "runtime", nodeVersion, "node.exe")
	for _, candidate := range []string{target, filepath.Join(launcherDir, "node.exe"), filepath.Join(launcherDir, "runtime", "node.exe")} {
		if verifyFile(candidate, nodeSHA256) {
			return candidate, nil
		}
	}
	onPath, _ := exec.LookPath("node.exe")
	for _, path := range []string{onPath, filepath.Join(os.Getenv("ProgramFiles"), "nodejs", "node.exe"),
		filepath.Join(os.Getenv("ProgramW6432"), "nodejs", "node.exe")} {
		if filepath.IsAbs(path) && supportedNode(ctx, path) {
			return path, nil
		}
	}
	if bundle, err := assets.Open("assets/node.exe.gz"); err == nil {
		defer bundle.Close()
		status("Primera apertura. Preparando el motor incluido…")
		reader, err := gzip.NewReader(bundle)
		if err != nil {
			return "", runtimeError{err}
		}
		defer reader.Close()
		if err := installRuntime(reader, target, nodeSHA256); err != nil {
			return "", runtimeError{err}
		}
		license, err := assets.ReadFile("assets/Node-LICENSE.txt")
		if err != nil {
			return "", runtimeError{err}
		}
		if err := os.WriteFile(filepath.Join(filepath.Dir(target), "Node-LICENSE.txt"), license, 0600); err != nil {
			return "", runtimeError{err}
		}
		return target, nil
	}
	status("Primera apertura. Descargando Node.js desde su sitio oficial…")
	client := &http.Client{Timeout: 3 * time.Minute, CheckRedirect: func(next *http.Request, via []*http.Request) error {
		if len(via) > 4 || next.URL.Scheme != "https" || next.URL.Host != "nodejs.org" {
			return errors.New("el sitio devolvió una dirección de descarga inesperada")
		}
		return nil
	}}
	err := downloadRuntime(ctx, client, nodeURL, target, nodeSHA256, func(percent int) {
		status("Primera apertura. Descargando Node.js… " + strconv.Itoa(percent) + "%")
	})
	if err != nil {
		return "", runtimeError{err}
	}
	return target, nil
}

var numericVersion = regexp.MustCompile(`^[0-9]{1,3}(\.[0-9]{1,3}){2}(-[0-9a-f]{12})?$`)

func stopPrevious(ctx context.Context, cache, stateFile string, previous readyState) error {
	version := previous.Version
	if version == "" {
		version = "2.1.1"
	}
	if !numericVersion.MatchString(version) {
		return errors.New("No se pudo identificar la versión anterior. Reinicia Windows y vuelve a abrir este ejecutable.")
	}
	// Stop only the process both listening on this port and launched from the expected app directory.
	script := `
$ErrorActionPreference = 'Stop'
$found = $false
foreach ($binding in Get-NetTCPConnection -State Listen -LocalPort ([int]$env:SAA_UPDATE_PORT)) {
  if ($binding.LocalAddress -notin @('127.0.0.1', '::1', '0.0.0.0', '::')) { continue }
  $app = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $binding.OwningProcess)
  if ($app.Name -ine 'node.exe' -or -not $app.CommandLine) { continue }
  if ($app.CommandLine.IndexOf($env:SAA_UPDATE_ENTRY, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
  if ($app.CommandLine.IndexOf($env:SAA_UPDATE_STATE, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
  $tail = '(?:^|\s)"?' + [regex]::Escape($env:SAA_UPDATE_INSTANCE) + '"?(?:\s+"?' + [regex]::Escape($env:SAA_UPDATE_VERSION) + '"?)?\s*$'
  if ($app.CommandLine -notmatch $tail) { continue }
  Stop-Process -Id $app.ProcessId -ErrorAction Stop
  $found = $true
  break
}
if (-not $found) { exit 1 }
`
	powershell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	limit, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	cmd := exec.CommandContext(limit, powershell, "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(os.Environ(),
		"SAA_UPDATE_PORT="+strconv.Itoa(previous.Port),
		"SAA_UPDATE_ENTRY="+filepath.Join(cache, "app-"+version, "server", "desktop.mjs"),
		"SAA_UPDATE_STATE="+stateFile, "SAA_UPDATE_INSTANCE="+previous.Instance, "SAA_UPDATE_VERSION="+version)
	hideProcess(cmd)
	if err := cmd.Run(); err != nil {
		return errors.New("No se pudo cerrar el servidor anterior de TEST-GO. Reinicia Windows y abre este ejecutable nuevamente.")
	}
	for limit.Err() == nil {
		if readyURL(limit, stateFile, previous.Instance) == "" {
			return nil
		}
		time.Sleep(150 * time.Millisecond)
	}
	return errors.New("El servidor anterior sigue abierto. Reinicia Windows y abre este ejecutable nuevamente.")
}

func installDesktop(ctx context.Context, self, cache, root string) error {
	folder := filepath.Join(cache, "Aplicacion")
	if err := os.MkdirAll(folder, 0700); err != nil {
		return err
	}
	target := filepath.Join(folder, "TEST-GO-"+appTag()+".exe")
	if !strings.EqualFold(filepath.Clean(self), target) && !fileExists(target) {
		original, err := os.Open(self)
		if err != nil {
			return err
		}
		defer original.Close()
		temp, err := os.CreateTemp(folder, "instalar-*.tmp")
		if err != nil {
			return err
		}
		defer os.Remove(temp.Name())
		_, copyErr := io.Copy(temp, original)
		closeErr := temp.Close()
		if err := errors.Join(copyErr, closeErr); err != nil {
			return err
		}
		if err := os.Rename(temp.Name(), target); err != nil && !fileExists(target) {
			return err
		}
	}
	icon := filepath.Join(folder, "test-go.ico")
	data, err := assets.ReadFile("assets/test-go.ico")
	if err != nil {
		return err
	}
	if err := os.WriteFile(icon, data, 0600); err != nil {
		return err
	}
	script := `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$desktop = $shell.SpecialFolders.Item('Desktop')
if (-not $desktop) { throw 'No se encontró el Escritorio de este usuario.' }
$link = $shell.CreateShortcut((Join-Path $desktop 'TEST-GO.lnk'))
$link.TargetPath = $env:TESTGO_INSTALL_EXE
$link.Arguments = '--data-root "' + $env:TESTGO_INSTALL_DATA + '"'
$link.WorkingDirectory = $env:TESTGO_INSTALL_DATA
$link.IconLocation = $env:TESTGO_INSTALL_ICON + ',0'
$link.Description = 'TEST-GO'
$link.Save()
`
	powershell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	limit, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(limit, powershell, "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(os.Environ(), "TESTGO_INSTALL_EXE="+target, "TESTGO_INSTALL_DATA="+root, "TESTGO_INSTALL_ICON="+icon)
	hideProcess(cmd)
	if output, err := cmd.CombinedOutput(); err != nil {
		if detail := strings.TrimSpace(string(output)); detail != "" {
			return errors.New(detail)
		}
		return err
	}
	return nil
}

func boot(ctx context.Context, status func(string), confirmUpgrade func() bool) (string, error) {
	self, err := os.Executable()
	if err != nil {
		return "", err
	}
	launcherDir := filepath.Dir(self)
	localAppData := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(localAppData) {
		return "", errors.New("Windows no indicó una carpeta de datos para este usuario")
	}
	cache := filepath.Join(localAppData, "TestGoAI")
	root := cache
	if _, err := os.Stat(filepath.Join(launcherDir, "server", "index.mjs")); err == nil {
		root = launcherDir
	}
	if len(os.Args) == 3 && os.Args[1] == "--data-root" && filepath.IsAbs(os.Args[2]) {
		root = filepath.Clean(os.Args[2])
	}
	for _, folder := range []string{cache, root} {
		if err := os.MkdirAll(folder, 0700); err != nil {
			return "", err
		}
	}
	sum := sha256.Sum256([]byte(strings.ToLower(filepath.Clean(root))))
	instance := fmt.Sprintf("%x", sum[:16])
	mutex, _, mutexErr := kernel.NewProc("CreateMutexW").Call(0, 1, uintptr(unsafe.Pointer(utf("Local\\TestGoAI-"+instance))))
	if mutex == 0 {
		return "", fmt.Errorf("no se pudo comprobar si la aplicación ya se está abriendo: %w", mutexErr)
	}
	defer kernel.NewProc("CloseHandle").Call(mutex)
	if mutexErr == syscall.Errno(183) {
		return "", errors.New("TEST-GO ya se está abriendo. Espera a que aparezca en el navegador")
	}
	defer kernel.NewProc("ReleaseMutex").Call(mutex)

	status("Preparando el acceso directo…")
	if err := installDesktop(ctx, self, cache, root); err != nil {
		return "", fmt.Errorf("no se pudo crear el acceso directo de TEST-GO: %w", err)
	}

	readyFile := filepath.Join(cache, "inicio-"+instance+".json")
	previous := readReady(readyFile, instance)
	updateRunning := false
	if address := readyURL(ctx, readyFile, instance); address != "" {
		if previous.Version == appTag() {
			return address, nil
		}
		updateRunning = true
	}
	node, err := resolveNode(ctx, cache, launcherDir, status)
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	status("Iniciando el servidor local…")
	target := filepath.Join(cache, "app-"+appTag())
	payload, err := fs.Sub(assets, "payload")
	if err != nil {
		return "", err
	}
	if err := preparePayload(target, payload); err != nil {
		return "", err
	}
	mainFile := filepath.Join(target, "server", "desktop.mjs")
	example := filepath.Join(root, ".env.example")
	if _, err := os.Stat(example); errors.Is(err, os.ErrNotExist) {
		template, err := assets.ReadFile("payload/.env.example")
		if err != nil {
			return "", err
		}
		if err := os.WriteFile(example, template, 0600); err != nil {
			return "", err
		}
	}

	if updateRunning {
		if !confirmUpgrade() {
			return "", context.Canceled
		}
		status("Aplicando la actualización al servidor local…")
		if err := stopPrevious(ctx, cache, readyFile, previous); err != nil {
			return "", err
		}
	}
	args := []string{}
	if config := filepath.Join(root, ".env"); fileExists(config) {
		args = append(args, "--env-file="+config)
	}
	args = append(args, mainFile, root, readyFile, instance, appTag())
	cmd := exec.Command(node, args...)
	// PF_AVX2_INSTRUCTIONS_AVAILABLE is documented as 40.
	if supported, _, _ := kernel.NewProc("IsProcessorFeaturePresent").Call(40); supported != 0 {
		cmd.Env = append(os.Environ(), "TESTGO_CPU_AVX2=1")
	}
	cmd.Dir = root
	hideProcess(cmd)
	logPath := filepath.Join(cache, "inicio-"+instance+".log")
	log, err := os.Create(logPath)
	if err != nil {
		return "", err
	}
	defer log.Close()
	cmd.Stdout, cmd.Stderr = log, log
	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("no se pudo iniciar el servidor: %w", err)
	}
	serverStopped := make(chan error, 1)
	go func() { serverStopped <- cmd.Wait() }()
	wait, stop := context.WithTimeout(ctx, 25*time.Second)
	defer stop()
	poll := time.NewTicker(200 * time.Millisecond)
	defer poll.Stop()
	for {
		select {
		case <-serverStopped:
			detail := "Revisa el registro de inicio en " + logPath
			if data, readErr := os.ReadFile(logPath); readErr == nil && len(data) > 0 && len(data) < 1200 {
				detail = strings.TrimSpace(string(data))
			}
			return "", errors.New(detail)
		case <-wait.Done():
			_ = cmd.Process.Kill()
			if ctx.Err() != nil {
				return "", ctx.Err()
			}
			return "", errors.New("el servidor local no respondió. Revisa el registro en " + logPath)
		case <-poll.C:
			if address := readyURL(wait, readyFile, instance); address != "" {
				return address, nil
			}
		}
	}
}

func fileExists(path string) bool {
	file, err := os.Stat(path)
	return err == nil && !file.IsDir()
}

func main() {
	runtime.LockOSThread()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cancelStartup = cancel
	window, label := showStartup()
	if window != 0 {
		defer user.NewProc("DestroyWindow").Call(window)
	}
	type result struct {
		address string
		err     error
	}
	done := make(chan result, 1)
	progress := make(chan string, 128)
	go func() {
		address, err := boot(ctx, func(text string) { progress <- text }, func() bool {
			return dialog(window, "TEST-GO tiene una versión anterior abierta. Si hay una importación en curso, espera a que termine.\n\n¿Cerrar esa versión para abrir la actualización?", 0x30|0x04|0x100) == 6
		})
		done <- result{address, err}
	}()
	for {
		dispatchMessages()
		select {
		case text := <-progress:
			if label != 0 {
				user.NewProc("SetWindowTextW").Call(label, uintptr(unsafe.Pointer(utf(text))))
			}
		case result := <-done:
			if errors.Is(ctx.Err(), context.Canceled) || errors.Is(result.err, context.Canceled) {
				return
			}
			if result.err == nil {
				if !openLink(result.address) {
					dialog(window, "La aplicación está abierta. Ingresa en tu navegador a "+result.address, 0x40)
				}
				return
			}
			var download runtimeError
			if errors.As(result.err, &download) {
				text := result.err.Error() + "\n\n¿Abrir la descarga oficial? Si guardas el archivo como node.exe junto al lanzador, vuelve a abrir la aplicación."
				if dialog(window, text, 0x10|0x04) == 6 {
					openLink(nodeURL)
				}
			} else {
				dialog(window, "No se pudo abrir la aplicación.\n\n"+result.err.Error(), 0x10)
			}
			return
		default:
			time.Sleep(35 * time.Millisecond)
		}
	}
}
