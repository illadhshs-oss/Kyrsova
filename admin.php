<?php
require_once __DIR__ . '/config.php';

$admin = requireAuth(['admin']);
$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';
$pdo = getDB();

$backupDir = dirname(__DIR__) . '/backups/';
if (!is_dir($backupDir)) {
    mkdir($backupDir, 0775, true);
}
$settingsFile = $backupDir . 'settings.json';

function loadBackupSettings(string $settingsFile): array {
    $defaults = ['frequency' => 'daily', 'time' => '00:00', 'keep' => 7];
    if (!file_exists($settingsFile)) {
        return $defaults;
    }
    $data = json_decode((string)file_get_contents($settingsFile), true);
    return is_array($data) ? array_merge($defaults, $data) : $defaults;
}

if ($method === 'GET' && $action === 'overview') {
    $users = $pdo->query('SELECT id, login, phone, role, status, last_activity FROM users ORDER BY id DESC')->fetchAll();
    $logs = $pdo->query('SELECT * FROM action_log ORDER BY id DESC LIMIT 100')->fetchAll();
    $backups = $pdo->query('SELECT * FROM backups ORDER BY id DESC')->fetchAll();
    $settings = loadBackupSettings($settingsFile);
    sendJson(['users' => $users, 'logs' => $logs, 'backups' => $backups, 'backup_settings' => $settings]);
}

if ($method === 'GET' && $action === 'download_backup') {
    $id = (int)($_GET['id'] ?? 0);
    $stmt = $pdo->prepare('SELECT filename FROM backups WHERE id = ?');
    $stmt->execute([$id]);
    $row = $stmt->fetch();

    if (!$row) {
        sendJson(['error' => 'Копію не знайдено'], 404);
    }

    $safeName = basename($row['filename']);
    $fullPath = $backupDir . $safeName;
    if (!file_exists($fullPath)) {
        sendJson(['error' => 'Файл резервної копії відсутній на диску'], 404);
    }

    header('Content-Type: application/sql');
    header('Content-Disposition: attachment; filename="' . $safeName . '"');
    header('Content-Length: ' . filesize($fullPath));
    readfile($fullPath);
    exit;
}

if ($method === 'POST' && $action === 'create_user') {
    $data = getJsonInput();
    $login = trim($data['login'] ?? '');
    $password = $data['password'] ?? '';
    $role = $data['role'] ?? '';

    if (mb_strlen($login) < 3 || mb_strlen($password) < 6 || !in_array($role, ['staff', 'admin'], true)) {
        sendJson(['error' => 'Перевірте логін (від 3 символів), пароль (від 6) та роль'], 400);
    }

    $check = $pdo->prepare('SELECT id FROM users WHERE login = ?');
    $check->execute([$login]);
    if ($check->fetch()) {
        sendJson(['error' => 'Такий логін уже існує'], 409);
    }

    $hash = password_hash($password, PASSWORD_DEFAULT);
    $stmt = $pdo->prepare('INSERT INTO users (login, password_hash, role, status) VALUES (?, ?, ?, \'active\')');
    $stmt->execute([$login, $hash, $role]);
    logAction($admin['login'], "Створив акаунт \"{$login}\" ({$role})");
    sendJson(['message' => 'Акаунт створено'], 201);
}

if ($method === 'POST' && $action === 'reset_password') {
    $data = getJsonInput();
    $userId = (int)($data['id'] ?? 0);
    $newPassword = $data['password'] ?? '';

    if (!$userId || mb_strlen($newPassword) < 6) {
        sendJson(['error' => 'Вкажіть користувача та новий пароль (мінімум 6 символів)'], 400);
    }

    $hash = password_hash($newPassword, PASSWORD_DEFAULT);
    $stmt = $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?');
    $stmt->execute([$hash, $userId]);
    logAction($admin['login'], "Скинув пароль користувачу ID={$userId}");
    sendJson(['message' => 'Пароль успішно скинуто']);
}

if ($method === 'POST' && $action === 'toggle_block') {
    $data = getJsonInput();
    $userId = (int)($data['id'] ?? 0);
    $status = ($data['status'] ?? 'blocked') === 'active' ? 'active' : 'blocked';

    if (!$userId) {
        sendJson(['error' => 'Не вказано ID користувача'], 400);
    }

    $stmt = $pdo->prepare('UPDATE users SET status = ? WHERE id = ?');
    $stmt->execute([$status, $userId]);
    logAction($admin['login'], "Змінив статус користувача ID={$userId} на \"{$status}\"");
    sendJson(['message' => 'Статус користувача оновлено']);
}

if ($method === 'POST' && $action === 'send_message') {
    $data = getJsonInput();
    $to = trim($data['to'] ?? '');
    $text = trim($data['text'] ?? '');

    if ($to === '' || $text === '') {
        sendJson(['error' => 'Оберіть отримувача та введіть текст повідомлення'], 400);
    }

    $recipientType = 'all';
    $recipientUserId = null;

    if (in_array($to, ['all', 'staff', 'customers'], true)) {
        $recipientType = $to;
    } elseif (str_starts_with($to, 'user:')) {
        $recipientType = 'user';
        $login = substr($to, 5);
        $uStmt = $pdo->prepare('SELECT id FROM users WHERE login = ?');
        $uStmt->execute([$login]);
        $u = $uStmt->fetch();
        if (!$u) {
            sendJson(['error' => 'Отримувача не знайдено'], 404);
        }
        $recipientUserId = (int)$u['id'];
    } else {
        sendJson(['error' => 'Некоректний отримувач'], 400);
    }

    $stmt = $pdo->prepare('INSERT INTO messages (sender_id, recipient_type, recipient_user_id, text) VALUES (?, ?, ?, ?)');
    $stmt->execute([$admin['id'], $recipientType, $recipientUserId, $text]);
    logAction($admin['login'], "Надіслав повідомлення ({$to})");
    sendJson(['message' => 'Повідомлення надіслано'], 201);
}

if ($method === 'POST' && $action === 'save_backup_settings') {
    $data = getJsonInput();
    $frequency = in_array($data['frequency'] ?? '', ['daily', 'weekly'], true) ? $data['frequency'] : 'daily';
    $time = preg_match('/^\d{2}:\d{2}$/', $data['time'] ?? '') ? $data['time'] : '00:00';
    $keep = max(1, min(30, (int)($data['keep'] ?? 7)));

    $settings = ['frequency' => $frequency, 'time' => $time, 'keep' => $keep];
    file_put_contents($settingsFile, json_encode($settings, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
    logAction($admin['login'], "Оновив розклад резервних копій ({$frequency}, {$time}, зберігати: {$keep})");
    sendJson(['message' => 'Розклад збережено', 'settings' => $settings]);
}

if ($method === 'POST' && $action === 'create_backup') {
    $filename = 'FMS_' . date('Y-m-d_Hi') . '.sql';
    $fullPath = $backupDir . $filename;

    $tables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
    $dump = "-- Резервна копія БД rozsadnyk_db\n-- Дата: " . date('Y-m-d H:i:s') . "\n\n";

    foreach ($tables as $table) {
        $rows = $pdo->query("SELECT * FROM `{$table}`")->fetchAll();
        foreach ($rows as $row) {
            $cols = array_map(fn($c) => "`{$c}`", array_keys($row));
            $vals = array_map(fn($v) => $v === null ? 'NULL' : $pdo->quote((string)$v), array_values($row));
            $dump .= "INSERT INTO `{$table}` (" . implode(', ', $cols) . ") VALUES (" . implode(', ', $vals) . ");\n";
        }
    }

    file_put_contents($fullPath, $dump);
    $size = filesize($fullPath);

    $stmt = $pdo->prepare('INSERT INTO backups (filename, size_bytes) VALUES (?, ?)');
    $stmt->execute([$filename, $size]);
    logAction($admin['login'], "Створив резервну копію {$filename}");

    $settings = loadBackupSettings($settingsFile);
    $keep = (int)$settings['keep'];
    $allBackups = $pdo->query('SELECT id, filename FROM backups ORDER BY id DESC')->fetchAll();
    if (count($allBackups) > $keep) {
        $toDelete = array_slice($allBackups, $keep);
        $delStmt = $pdo->prepare('DELETE FROM backups WHERE id = ?');
        foreach ($toDelete as $old) {
            $oldPath = $backupDir . basename($old['filename']);
            if (file_exists($oldPath)) {
                unlink($oldPath);
            }
            $delStmt->execute([$old['id']]);
        }
    }

    sendJson(['message' => 'Резервну копію створено', 'filename' => $filename], 201);
}

if ($method === 'DELETE' && $action === 'delete_backup') {
    $id = (int)($_GET['id'] ?? 0);
    $stmt = $pdo->prepare('SELECT filename FROM backups WHERE id = ?');
    $stmt->execute([$id]);
    $row = $stmt->fetch();

    if (!$row) {
        sendJson(['error' => 'Копію не знайдено'], 404);
    }

    $fullPath = $backupDir . basename($row['filename']);
    if (file_exists($fullPath)) {
        unlink($fullPath);
    }

    $del = $pdo->prepare('DELETE FROM backups WHERE id = ?');
    $del->execute([$id]);
    logAction($admin['login'], "Видалив резервну копію {$row['filename']}");
    sendJson(['message' => 'Резервну копію видалено']);
}

sendJson(['error' => 'Невідомий запит'], 404);
