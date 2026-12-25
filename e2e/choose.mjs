import {expect} from '@playwright/test'
export async function chooseEdition(page,id){
 const rail=page.locator('#rail')
 if(!await rail.isVisible())await page.locator('#openVenues').click()
 const year=page.locator('[data-edition="'+id+'"]')
 const group=page.locator('#venues details').filter({has:year})
 if(!await year.isVisible())await group.locator('summary').click()
 await year.click()
 await expect(year).toHaveAttribute('aria-current','true')
}
