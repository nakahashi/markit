import './menu.scss';

// preload で公開されたAPI（操作はメインプロセスが行う）
const markitMenu = window.markitMenu;

const on = (id: string, action: () => void) => document.getElementById(id)?.addEventListener('click', action);

on('new-post', markitMenu.newPost);
on('restore', markitMenu.restore);
on('settings', markitMenu.openSettings);
on('quit', markitMenu.quit);
