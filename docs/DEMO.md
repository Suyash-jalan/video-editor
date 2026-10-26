# Local creative demo

1. Start Docker Desktop, run docker compose up -d and pnpm run doctor.
2. Run pnpm dev and keep it open. In a second terminal run pnpm seed.
3. Visit http://localhost:5173 and sign in as demo@cutline.local / cutline-demo-local.
4. Open the synthetic creative demo. Its color/test-pattern video and sine music are generated locally. The transcript is explicitly canned fixture data, not recognized speech.
5. Enter: Tighten the first 15 seconds, remove repeated takes, add B-roll, add captions and music, and generate three Shorts.
6. Review the plan and changed timeline. Click Reject B-roll change to replan without that intent, or keep it. Render draft preview if desired; its MP4 appears in Export.
7. Save each Short project independently. Commit the main draft; Undo reverses that action in one step, and Redo restores it.
8. Export the main timeline. Open each Short through Projects and use the Shorts preset to download a vertical MP4. SRT/VTT and project diagnostics are available in the Export panel.

The Playwright test tests/e2e/creative-demo.spec.ts also forces a multipart upload connection failure and verifies retry, acceptance/rejection, history and all four downloads. Generated outputs are .local/demo-main.mp4 and .local/demo-short-1.mp4 through demo-short-3.mp4.

For real speech, install apps/worker-ml/requirements.txt in .venv and set ASR_PROVIDER=faster-whisper before restarting dev. Compatible model endpoints are optional and need explicit configuration; the full real-provider creative-quality gate is not yet verified.
