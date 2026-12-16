# Быстрый старт HASW

HASW хранит карточки задач и спецификации в Git. По ID карточки разработчик или агент получает ближайшее действие, критерии приёмки и ссылки на нужные файлы. Маршруты связывают области проекта с правилами, кодом и проверками.

## Установка

Нужен Node.js 22.x начиная с 22.20.0 или Node.js 24 и новее. Установите HASW из npm.

```sh
npm install -g human-ai-spec-workflow
hasw --version
```

Сборка из исходников описана в [руководстве для разработчиков](../CONTRIBUTING.md#packaging).

## Первая задача

Перейдите в папку проекта, где будете работать.

```sh
hasw init --locale ru --tools opencode,codex
hasw route
hasw new improve-checkout --title "Улучшить оформление заказа"
hasw context improve-checkout --resume
```

Откройте Markdown-файл, который напечатала команда `hasw new`. Опишите цель и критерии, проведите проверки и запишите результаты. В разделе «Продолжение» укажите ближайшее действие и последнюю подтверждённую точку. Следующему агенту можно передать только ID задачи. В OpenCode используйте `/hasw-resume improve-checkout`.

Заполните критерии и посмотрите предпросмотр перед закрытием.

```sh
hasw check improve-checkout
hasw archive improve-checkout --preview
hasw archive improve-checkout
```

Конфигурация находится в `.hasw/config.yaml`. Можно добавить `--route <id>` при создании карточки, `--detailed` для большой задачи и `--json` для машинного вывода. Если фронтенд и бэкенд ведут один контракт, подключите их к [общему хранилищу](WORKFLOW.md#share-changes-across-repositories). Уже начатую задачу OpenSpec можно [продолжить по её ID](WORKFLOW.md#run-an-openspec-change-in-place).

[Полное описание команд и настроек](WORKFLOW.md) · [Формат HSpec](HSPEC.md) · [Замеры](BENCHMARKS.md)
