import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from './App';

describe('SuperAI 丝滑补帧台 Workbench', () => {
  it('renders clean empty state initially with brand icon and zero fake records', () => {
    render(<App />);
    expect(screen.getByText('SuperAI 丝滑补帧台')).toBeInTheDocument();
    const icon = screen.getByAltText('SuperAI 标志') as HTMLImageElement;
    expect(icon.getAttribute('src')).toBe('./superai-icon.svg');
    expect(screen.getByText('将低帧率视频提升至丝滑高帧率')).toBeInTheDocument();
    expect(screen.getByText(/暂无已完成任务/)).toBeInTheDocument();
  });

  it('loads sample 15fps clip and runs real 2x interpolation with anti-ghosting', async () => {
    render(<App />);
    const sampleButtons = screen.getAllByRole('button', { name: /载入示例低帧率片段/ });
    fireEvent.click(sampleButtons[0]);

    await waitFor(
      () => {
        expect(screen.getByText('原片低帧率参考')).toBeInTheDocument();
        expect(screen.getByText('丝滑补帧实时画布')).toBeInTheDocument();
        expect(screen.getByText('逐帧检视胶片条')).toBeInTheDocument();
      },
      { timeout: 10000 }
    );

    // 16 source frames at 2x => 31 output frames
    expect(screen.getByText('01 / 31')).toBeInTheDocument();
  });

  it('opens Settings modal with empty credentials, password inputs, and closes on Escape', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '打开设置' }));

    expect(screen.getByRole('dialog', { name: '引擎与凭据设置' })).toBeInTheDocument();

    const bridgeInput = screen.getByLabelText(/本地补帧加速服务地址/) as HTMLInputElement;
    const aiUrlInput = screen.getByLabelText(/推理服务地址/) as HTMLInputElement;
    const aiKeyInput = screen.getByLabelText(/推理服务密钥/) as HTMLInputElement;
    const mediaKeyInput = screen.getByLabelText(/媒体云存储访问密钥/) as HTMLInputElement;
    const mediaSecretInput = screen.getByLabelText(/媒体云存储签名密钥/) as HTMLInputElement;

    expect(bridgeInput.value).toBe('');
    expect(bridgeInput.placeholder).toBe('http://127.0.0.1:11434/v1');
    expect(aiUrlInput.value).toBe('');
    expect(aiUrlInput.placeholder).toBe('https://api.example.com/v1');

    expect(aiKeyInput.value).toBe('');
    expect(aiKeyInput.type).toBe('password');
    expect(mediaKeyInput.value).toBe('');
    expect(mediaKeyInput.type).toBe('password');
    expect(mediaSecretInput.value).toBe('');
    expect(mediaSecretInput.type).toBe('password');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '引擎与凭据设置' })).not.toBeInTheDocument();
  });
});
