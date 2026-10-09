declare module 'virtual:oss-notices' {
  export interface OssNotice {
    name: string
    version: string
    license: string
    /** Index into `texts`, or null when the package ships no licence file. */
    text: number | null
  }
  export const notices: OssNotice[]
  export const texts: string[]
  export const projectLicense: { title: string; text: string } | null
}
