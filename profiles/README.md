# Local Multi-Identity Profiles

This folder stores Harry Neo's role-specific career-ops identities.

career-ops itself reads one active set of user files:

- `cv.md`
- `config/profile.yml`
- `modes/_profile.md`

Each role folder stores:

- `cv.zh.md` - Chinese primary resume
- `cv.en.md` - English support resume
- `profile.yml` - candidate identity, target roles, compensation, proof points
- `_profile.md` - role-specific framing and application guidance
- `source-notes.md` - LinkedIn/Liepin extraction notes and confirmation gaps

Available roles:

- `vision-robotics` - 视觉/机器人工程师
- `ai-algorithm-application` - AI/算法/应用工程师
- `product-manager` - 产品经理
- `trade-business-manager` - 商贸经理

Switch active role and language:

```bash
./switch-profile.sh vision-robotics --lang zh
./switch-profile.sh ai-algorithm-application --lang en
```

Then run:

```bash
npm run doctor
npm run preview
```

Source scope: LinkedIn and Liepin profile/resume pages only. Messages, applications, cookies, passwords, and browser storage were not read.
