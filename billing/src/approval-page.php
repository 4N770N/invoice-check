<!doctype html>
<html lang="fi">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= $h($title) ?></title>
<style>
  :root { color-scheme: light dark; --bg: #f4f5f2; --card: #fff; --text: #1d2521; --soft: #5b6660; --line: #dde2dd; --go: #17694a; --go-text: #fff; --bad: #a8321f; }
  @media (prefers-color-scheme: dark) { :root { --bg: #141917; --card: #1d2421; --text: #e8ece9; --soft: #a0aca5; --line: #333d38; --go: #6cc79f; --go-text: #0e1a14; --bad: #f09a88; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
  main { width: 100%; max-width: 480px; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 28px; }
  h1 { margin: 0 0 4px; font-size: 26px; line-height: 1.25; }
  .intro, dt { color: var(--soft); }
  .intro { margin: 0; }
  dl { margin: 20px 0; border-top: 1px solid var(--line); }
  dl div { padding: 10px 0; border-bottom: 1px solid var(--line); }
  dt { font-size: 14px; }
  dd { margin: 0; overflow-wrap: anywhere; }
  label { display: block; margin-bottom: 6px; }
  input { width: 100%; padding: 11px 12px; font: inherit; color: inherit; background: var(--bg); border: 1px solid var(--soft); border-radius: 8px; }
  .buttons { display: flex; gap: 10px; margin-top: 14px; }
  button { flex: 1; padding: 12px; font: inherit; font-weight: 600; border-radius: 8px; border: 1px solid var(--line); background: none; color: var(--text); cursor: pointer; }
  button.go { background: var(--go); border-color: var(--go); color: var(--go-text); }
  :focus-visible { outline: 3px solid var(--go); outline-offset: 2px; }
  .error { color: var(--bad); font-weight: 600; }
  .state { margin: 0; font-weight: 600; }
</style>
<main>
  <h1><?= $h($title) ?></h1>
  <p class="intro">Korjausehdotus <?= $h($id) ?><?= $state === null ? ". Mitään ei tapahdu, ennen kuin hyväksyt sen." : "" ?></p>
  <dl>
<?php foreach ($rows as $name => $value): ?>
    <div><dt><?= $h($name) ?></dt><dd><?= $h($value) ?></dd></div>
<?php endforeach ?>
  </dl>
<?php if ($error !== ''): ?>
  <p class="error" role="alert"><?= $h($error) ?></p>
<?php endif ?>
<?php if ($state !== null): ?>
  <p class="state" role="status"><?= $h($state) ?></p>
<?php else: ?>
  <form method="post">
    <label for="pin">PIN-koodisi</label>
    <input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required autofocus>
    <div class="buttons">
      <button class="go" name="decision" value="approve">Hyväksy</button>
      <button name="decision" value="reject">Hylkää</button>
    </div>
  </form>
<?php endif ?>
</main>
</html>
