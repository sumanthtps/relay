// What a folder says about itself, before a project is made from it.
export interface FirstLook {
  path: string
  folder: boolean
  // A Git folder with a commit. A second one becomes another repository of the project.
  repo: boolean
  files: number | null
  // There are more files than were counted.
  more: boolean
  name: string
  instructions: string
  tasks: string[]
  // The folder is already a project, so nothing is suggested over what is there.
  known: boolean
  // Things in it that act by themselves. They are asked about before anything opens the folder.
  risks: number
}
