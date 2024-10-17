

use crate::agents::pleading_agents::facts_generator::facts_generator;
use crate::agents::pleading_agents::legal_defense_generator::legality_basis;
use crate::agents::pleading_agents::pleading_content::pleading_content_generator;
use crate::models::auto_drafter_object::FormDetails;
use actix_web::{post, web, HttpResponse, Responder};
use std::collections::HashMap;
// Handler function to process form in Pleadings
#[post("/form_response")]

async fn pleadings_form(data: web::Json<FormDetails>) -> impl Responder {
     // Call the first function, check for errors
     let facts = match facts_generator(&data).await {
        Ok(first_str) => first_str,
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error: {}", e)),
    };

    let legal_basis = match legality_basis(&facts).await {
        Ok(legality) => legality,
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error: {}", e)),
    };
    
    let pleadings = match pleading_content_generator(&facts, &legal_basis).await {
        Ok(final_str) => final_str,
        Err(e) => return HttpResponse::InternalServerError().body(format!("Error:: {}", e)),
    };
    let mut response: HashMap<String, String> = HashMap::new();
            response.insert("response".to_string(), pleadings);

    HttpResponse::Ok().json(response)

}
