package backup

// LockDirectoryForTest даёт тестам взять ту же блокировку, что и Backup.
func LockDirectoryForTest(dir string) (func(), error) {
	return lockDirectory(dir)
}