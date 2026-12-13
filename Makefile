.PHONY: install
install:
	npm install

.PHONY: build
build:
	npm run build

.PHONY: dev
dev:
	npm run dev

.PHONY: clean
clean:
	rm -rf ./dist
	rm -rf ./node_modules

.PHONY: run
run:
	make

.PHONY: test
test:
	npm test

.PHONY: dev-install
dev-install:
	git config --local commit.template .gitmessage.txt
