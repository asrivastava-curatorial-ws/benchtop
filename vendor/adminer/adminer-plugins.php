<?php
// Plugins that need settings; the others in adminer-plugins/ load themselves.
// SQLite has no passwords, so Adminer asks for one Benchtop makes for each session
// (shown in Benchtop's Adminer tool), and accepts no other.
include_once __DIR__ . '/adminer-plugins/login-password-less.php';
$password = getenv('BENCHTOP_ADMINER_PASSWORD');
if ($password === false || $password === '') {
	$password = bin2hex(random_bytes(16));
}
return array(
	new AdminerLoginPasswordLess(password_hash($password, PASSWORD_DEFAULT)),
);
