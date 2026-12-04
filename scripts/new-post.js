/* This is a script to create a new post markdown file with front-matter */

import fs from "fs"
import path from "path"

function getDate() {
  const today = new Date()
  const year = today.getFullYear()
  const month = String(today.getMonth() + 1).padStart(2, "0")
  const day = String(today.getDate()).padStart(2, "0")

  return `${year}-${month}-${day}`
}

const args = process.argv.slice(2)

if (args.length === 0) {
  console.error(`Error: No filename argument provided
Usage: pnpm new-post <filename>`)
  process.exit(1) // Terminate the script and return error code 1
}

const inputName = args[0]
if (/\.mdx$/i.test(inputName)) {
  console.error("Error: MDX posts are not supported. Use a .md filename.")
  process.exit(1)
}
const fileName = `${inputName.replace(/\.md$/i, "")}.md`

const targetDir = path.resolve("./src/content/posts/")
const fullPath = path.resolve(targetDir, fileName)
const relativePath = path.relative(targetDir, fullPath)
if (
  relativePath === ".." ||
  relativePath.startsWith(`..${path.sep}`) ||
  path.isAbsolute(relativePath)
) {
  console.error("Error: Filename must resolve inside the posts directory")
  process.exit(1)
}

if (!fs.existsSync(targetDir)) {
  fs.mkdirSync(targetDir, { recursive: true })
}

const realTargetDir = fs.realpathSync(targetDir)
const isWithinPosts = (candidate) => {
  const relative = path.relative(realTargetDir, candidate)
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  )
}
const ensurePathWithinPosts = (candidate) => {
  let existingPath = candidate
  while (!fs.existsSync(existingPath)) {
    const parentPath = path.dirname(existingPath)
    if (parentPath === existingPath) break
    existingPath = parentPath
  }

  if (!isWithinPosts(fs.realpathSync(existingPath))) {
    console.error("Error: Filename must resolve inside the posts directory")
    process.exit(1)
  }
}

ensurePathWithinPosts(path.dirname(fullPath))
const displayPath = path.relative(process.cwd(), fullPath)
let targetEntryExists = false
try {
  fs.lstatSync(fullPath)
  targetEntryExists = true
} catch (error) {
  if (error.code !== "ENOENT") throw error
}
if (targetEntryExists) {
  console.error(`Error: File ${displayPath} already exists `)
  process.exit(1)
}

// recursive mode creates multi-level directories
const dirPath = path.dirname(fullPath)
fs.mkdirSync(dirPath, { recursive: true })
ensurePathWithinPosts(dirPath)

const content = `---
title: ${JSON.stringify(args[0])}
published: ${getDate()}
description: ''
image: ''
tags: []
category: ''
draft: false 
lang: 'zh_CN'
translationKey: ''
---
`

fs.writeFileSync(fullPath, content, { flag: "wx" })

console.log(`Post ${displayPath} created`)
