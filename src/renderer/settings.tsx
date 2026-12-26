import {useCallback, useEffect, useState, type ChangeEvent, type FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import '../../vendor/bootstrap/css/bootstrap.min.css';
import './settings.scss';
import type {Settings} from '../shared/types';

// preload で公開されたAPI（設定の読み書きはメインプロセスが行う）
const markitSettings = window.markitSettings;

const selectFolder = () => markitSettings.selectFolder();
const openFolder = () => markitSettings.openFolder();
// Enter で送信してページを読み込み直さないようにする
const preventSubmit = (e: FormEvent) => e.preventDefault();

// 設定の画面。変更はその場でメインプロセスへ送って反映する（保存ボタンはない）
function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    markitSettings.onChanged(setSettings);
    void markitSettings.get().then(setSettings);
  }, []);

  const changeConfirm = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const confirm = e.target.checked;
    setSettings((current) => current && {...current, confirmPermanentDelete: confirm});
    markitSettings.setConfirmPermanentDelete(confirm);
  }, []);

  if (!settings) {
    return null;
  }

  return (
    <form className="settings" onSubmit={preventSubmit}>
      <div className="form-group">
        <label>付箋フォルダ</label>
        <div className="folder" id="folder" title={settings.folder}>{settings.folder}</div>
        <button type="button" className="btn btn-default btn-sm" id="select-folder" onClick={selectFolder}>
          変更...
        </button>
        {' '}
        <button type="button" className="btn btn-default btn-sm" id="open-folder" onClick={openFolder}>
          開く
        </button>
      </div>
      <div className="checkbox">
        <label>
          <input
            type="checkbox"
            id="confirm-permanent-delete"
            checked={settings.confirmPermanentDelete}
            onChange={changeConfirm}
          />
          完全に削除するときに確認ダイアログを表示する
        </label>
      </div>
    </form>
  );
}

createRoot(document.getElementById('container')!).render(<SettingsView />);
